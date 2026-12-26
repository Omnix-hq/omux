"""Check tracked Markdown and periodically sample external links on reviewed hosts."""

from datetime import date
import hashlib
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import unquote, urlsplit
import http.client

from insights import clean, save

# Never fetch arbitrary hosts supplied by PRs. Do not follow redirects or send credentials.
PUBLIC_HOSTS = {
    "github.com",
    "docs.github.com",
    "www.omni-x.co.in",
    "omux.site",
    "omnix-cli.site",
    "docs.python.org",
    "developer.apple.com",
    "docs.rs",
}


def links(text):
    text = re.sub(r"(?ms)^```.*?^```.*?$|`[^`\n]+`", "", text)
    return re.findall(r"(?:\]\(|^\[[^\]]+\]:\s*)<?([^\s)>]+)", text, flags=re.M)


def check_external(url):
    parts = urlsplit(url)
    conn = http.client.HTTPSConnection(parts.hostname, timeout=5)
    try:
        conn.request("HEAD", parts.path or "/", headers={"User-Agent": "Omnix-doc-check"})
        response = conn.getresponse()
        if response.status == 429:
            return "rate limited"
        if response.status in (404, 410):
            return "missing"
        return "unverified" if response.status >= 400 else "reachable"
    except (OSError, ValueError, http.client.HTTPException):
        return "unverified"
    finally:
        conn.close()


def main():
    root = Path.cwd()
    tracked = subprocess.check_output(["git", "ls-files", "-z"], text=True).split("\0")
    stale, missing, external = [], [], set()
    for name in tracked:
        if not name.endswith(".md") or not Path(name).is_file() or Path(name).is_symlink():
            continue
        doc = Path(name)
        body = doc.read_text(errors="replace")
        for url in links(body):
            try:
                parts = urlsplit(url)
            except ValueError:
                continue
            if parts.netloc or parts.scheme:
                if (
                    parts.scheme == "https"
                    and parts.netloc in PUBLIC_HOSTS
                    and not parts.query
                    and "/settings/" not in parts.path
                    and "/private/" not in parts.path
                ):
                    external.add(url.split("#")[0])
            elif parts.path:
                target = (doc.parent / unquote(parts.path)).resolve()
                if not target.is_relative_to(root) or not target.exists():
                    missing.append(f"{clean(name)} → {clean(parts.path)}")
    # Query history once. Old documents are review candidates, not proof of an error.
    history = subprocess.check_output(
        ["git", "log", "-500", "--format=@%ct", "--name-only", "--", "*.md"], text=True
    )
    seen = set()
    stamp = 0
    for row in history.splitlines():
        if re.fullmatch(r"@[0-9]+", row):
            stamp = int(row[1:])
        elif row.endswith(".md") and row in tracked and row not in seen:
            seen.add(row)
            age = int((time.time() - stamp) / 86400)
            if age >= 180:
                stale.append(f"{clean(row)} ({age} days)")
    if os.getenv("GITHUB_EVENT_NAME") == "pull_request":
        base = os.environ["BASE_SHA"]
        if not re.fullmatch("[a-f0-9]{40}", base):
            raise ValueError("Invalid baseline")
        changed = subprocess.check_output(
            ["git", "diff", "--name-only", base, "HEAD"], text=True
        ).splitlines()
        if any(re.search(r"commands?/|/routers/|/settings|/cli/|/install|/views?", p) for p in changed):
            if not any(p.endswith(".md") for p in changed):
                stale.append("User-facing code changed without Markdown. Check examples and screenshots.")
    checked = 0
    unknown = []
    if os.getenv("GITHUB_EVENT_NAME") in {"schedule", "workflow_dispatch"}:
        seed = str(date.today().isocalendar()[:2])
        for url in sorted(external, key=lambda u: hashlib.sha256((seed + u).encode()).digest())[:20]:
            state = check_external(url)
            checked += 1
            if state == "missing":
                missing.append(clean(url))
            elif state != "reachable":
                unknown.append(clean(url))
            if state == "rate limited":
                break
            time.sleep(1)
    lines = [
        "# Documentation",
        f"Missing links: {len(missing)}. External sample: {checked}/{len(external)}.",
        "## Broken links",
        *["- " + x for x in missing[:60]],
        "## Review for freshness",
        *["- " + x for x in stale[:40]],
        "## Could not verify",
        *["- " + x for x in unknown],
    ]
    save("documentation.md", lines)
    if stale or missing:
        print("::warning::Review the documentation report for stale pages or broken links.")


if __name__ == "__main__":
    main()
