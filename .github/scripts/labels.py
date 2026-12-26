"""Label issues and PRs using only trusted definitions and GitHub metadata."""

import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import quote

CONTEXT = "PR change type"
TYPES = {
    "bug": ("d73a4a", "Correct unexpected behavior"),
    "enhancement": ("a2eeef", "Add a feature or improve existing behavior"),
    "documentation": ("0075ca", "Improve instructions, examples or reference material"),
    "accessibility": ("7057ff", "Improve accessibility or assistive technology support"),
    "performance": ("0e8a16", "Improve speed or resource usage"),
    "refactor": ("5319e7", "Restructure code while keeping behavior unchanged"),
    "type: testing": ("bfdadc", "Add tests or verify behavior"),
    "maintenance": ("c5def5", "Maintain dependencies, tooling or CI"),
}
CATALOG = {
    "roadmap: approved": ("0e8a16", "Approved by maintainers for the public roadmap"),
    **TYPES,
    "needs-triage": ("fbca04", "Review and classify this issue"),
    "type: tracking": ("d4c5f9", "Coordinate related issues"),
    "question": ("d876e3", "Answer a usage or project question"),
    "good first issue": ("7057ff", "Suitable for a first contribution"),
    "help wanted": ("008672", "Additional help is welcome"),
    "breaking-change": ("b60205", "Maintainer release override for a major version"),
    "skip-release": ("ededed", "Maintainer release override to skip publication"),
    "area: workspace": ("1d76db", "Workspaces, tasks or decisions"),
    "area: control": ("1d76db", "Mobile control, pairing or approvals"),
    "area: terminal": ("1d76db", "Terminal input, display or shells"),
    "area: onboarding": ("1d76db", "First launch and sign-in"),
    "area: ci": ("1d76db", "GitHub Actions and continuous integration"),
    "area: packaging": ("1d76db", "Installers, releases or updates"),
    **{f"platform: {name}": ("006b75", f"Affects {name}")
       for name in ("Android", "iOS", "macOS", "Windows", "Linux")},
    **{f"priority: {level}": (color, description)
       for level, color, description in (("P1", "b60205", "Critical blocker"),
                                         ("P2", "fbca04", "Important improvement"),
                                         ("P3", "c2e0c6", "Lower priority"))},
    **{f"difficulty: {level}": ("d4c5f9", f"Estimated difficulty is {level}")
       for level in ("beginner-friendly", "moderate", "hard")},
}
ISSUE_KINDS = set(TYPES) | {"type: tracking", "question", "invalid", "duplicate", "wontfix"}
TITLE_HINTS = {
    "platform: Android": r"android|apk",
    "platform: iOS": r"ios|iphone|ipad",
    "platform: macOS": r"mac|macos|macbook",
    "platform: Windows": r"windows|win32",
    "platform: Linux": r"linux|ubuntu|debian",
    "area: control": r"pairing|tailscale|mobile access|approvals?",
    "area: terminal": r"terminal|shell|scrollback",
    "area: workspace": r"workspaces?|tasks?|decisions?",
    "area: onboarding": r"onboarding|sign[ -]?in|login",
    "area: ci": r"ci|github actions",
    "area: packaging": r"installers?|updates?|releases?",
}


def issue_labels(title, body, existing):
    result = {label for label, pattern in TITLE_HINTS.items()
              if re.search(rf"\b(?:{pattern})\b", title, re.IGNORECASE)}
    if not existing & ISSUE_KINDS:
        if re.search(r"^#{2,3} Steps to reproduce\s*$", body, re.MULTILINE | re.IGNORECASE):
            result.add("bug")
        elif re.search(r"^#{2,3} What would help\?\s*$", body, re.MULTILINE | re.IGNORECASE):
            result.add("enhancement")
        elif re.match(r"^\[?bug\b", title, re.IGNORECASE):
            result.add("bug")
        elif re.match(r"^\[?(?:feature|enhancement)\b", title, re.IGNORECASE):
            result.add("enhancement")
        else:
            result.add("needs-triage")
    return result


def pr_type(body):
    # Only parse the template section. Free text cannot request other labels.
    visible = re.sub(r"<!--.*?-->", "", body, flags=re.DOTALL)
    visible = re.sub(r"(?ms)^[ \t]*(```|~~~).*?^\s*\1[ \t]*\r?$", "", visible)
    sections = re.split(r"(?im)^##[ \t]+change type[ \t]*\r?$", visible)
    if len(sections) != 2:
        return None
    section = re.split(r"(?m)^#{1,6}\s+", sections[1], maxsplit=1)[0]
    checked = re.findall(r"(?im)^\s*[-*] \[x\][ \t]+([^\r\n]+)", section)
    if len(checked) != 1:
        return None
    match = re.fullmatch(r"`([^`]+)`(?:[ \t]+.*)?", checked[0])
    return match[1] if match and match[1] in TYPES else None


def file_labels(files):
    labels = set()
    for item in files:
        path = item["filename"].lower()
        if path.startswith(".github/workflows/"):
            labels.add("area: ci")
        if path.startswith(("android/", "src-tauri/gen/android/")):
            labels.add("platform: Android")
        if path.startswith(("mobile/", "src-tauri/gen/apple/")):
            labels.add("platform: iOS")
        if path.startswith("sources/omux/"):
            labels.add("platform: macOS")
        if path.startswith("windows/"):
            # Omux's Windows directory also contains its Linux implementation.
            if "linux" not in path and not path.endswith(".sh"):
                labels.add("platform: Windows")
            if not path.endswith((".ps1", ".nsi")) and "win32" not in path and not re.search(r"windows[-.]", path):
                labels.add("platform: Linux")
        for label, pattern in (("area: control", r"pairing|mobileaccess|phone-|/control/"),
                               ("area: workspace", r"workspace|desktop_views"),
                               ("area: terminal", r"terminal|scrollback"),
                               ("area: packaging", r"installer|package-|release|updat(er|es)")):
            if re.search(pattern, path):
                labels.add(label)
    return labels


def api(path, *, method="GET", data=None, pages=False):
    args = ["gh", "api", "--method", method, f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"]
    if pages:
        args.extend(["--paginate", "--slurp"])
    if data is not None:
        args.extend(["--input", "-"])
    raw = subprocess.check_output(args, text=True, input=json.dumps(data) if data is not None else None)
    result = json.loads(raw) if raw.strip() else None
    return [item for page in result for item in page] if pages else result


def names(labels):
    return {label["name"].lower() for label in labels}


def ensure_labels(wanted):
    existing = names(api("labels?per_page=100", pages=True))
    missing = sorted(name for name in wanted if name.lower() not in existing)
    for index, name in enumerate(missing):
        if index:
            time.sleep(1)  # Pace first-time catalog creation.
        color, description = CATALOG[name]
        try:
            api("labels", method="POST", data=dict(name=name, color=color, description=description))
        except subprocess.CalledProcessError as error:
            # Ignore only a concurrent creation. Never retry a rate limit or access denial.
            try:
                details = json.loads(error.output or "{}")
            except ValueError:
                raise error
            if not any(isinstance(item, dict) and item.get("code") == "already_exists"
                       for item in details.get("errors", [])):
                raise


def apply(number, current, wanted, obsolete):
    missing = {name for name in wanted if name.lower() not in current}
    if missing:
        ensure_labels(missing)
        api(f"issues/{number}/labels", method="POST", data={"labels": sorted(missing)})
    for name in sorted(current & obsolete):
        api(f"issues/{number}/labels/{quote(name, safe='')}", method="DELETE")


def status(sha, state, description):
    url = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    api(f"statuses/{sha}", method="POST", data=dict(
        context=CONTEXT, state=state, description=description, target_url=url))


def label_pr(number):
    pr = api(f"pulls/{number}")
    if pr["state"] != "open":
        return
    sha = pr["head"]["sha"]
    status(sha, "pending", "Checking the Change type section")
    try:
        selected = pr_type(pr["body"] or "")
        if not selected:
            message = "Edit the PR description and check exactly one option under Change type."
            status(sha, "failure", message)
            raise SystemExit("::error::" + message)
        files = api(f"pulls/{number}/files?per_page=100", pages=True)
        current = names(pr["labels"])
        # Older PRs may use the alternate labels supported by the release workflow.
        if ("feature" in current and selected != "enhancement") or ("fix" in current and selected != "bug"):
            message = "The selected type conflicts with a feature or fix label. Ask a maintainer to reconcile the labels."
            status(sha, "failure", message)
            raise SystemExit("::error::" + message)
        apply(number, current, file_labels(files) | {selected}, set(TYPES) - {selected})
        actual = names(api(f"issues/{number}/labels?per_page=100", pages=True))
        if actual & set(TYPES) != {selected}:
            raise RuntimeError("Could not confirm the selected label")
    except subprocess.CalledProcessError:
        # Leave the gate pending instead of making another request after an API failure.
        raise
    except Exception:
        status(sha, "error", "Could not verify labels. Check workflow permissions and retry.")
        raise
    status(sha, "success", f"Change type is {selected}")


def main():
    event = os.environ["GITHUB_EVENT_NAME"]
    payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    if event in {"push", "workflow_dispatch"}:
        ensure_labels(CATALOG)
    elif event == "issues":
        number = int(payload["issue"]["number"])
        issue = api(f"issues/{number}")
        current = names(issue["labels"])
        wanted = issue_labels(issue["title"], issue["body"] or "", current)
        apply(number, current, wanted, {"needs-triage"} - wanted)
    elif event == "pull_request_target":
        label_pr(int(payload["number"]))


if __name__ == "__main__":
    main()
