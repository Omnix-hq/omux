"""Repository-local GitHub metadata reports. Never execute issue or PR content."""

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import time
from urllib.parse import urlencode

REPO = os.getenv("GITHUB_REPOSITORY", "")
OUT = Path("reports")
NOW = datetime.now(timezone.utc)
SINCE = (NOW - timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%SZ")
MARKER = "<!-- omnix-first-contribution-v1 -->"


def api(path, data=None):
    # Use the job token only for fixed GitHub API routes. Never pass metadata to a shell.
    args = ["gh", "api", path]
    if data is not None:
        args += ["--method", "POST", "--input", "-"]
    return json.loads(
        subprocess.check_output(
            args, text=True, timeout=40, input=json.dumps(data) if data is not None else None
        )
    )


def pages(path, params=None, key=None, limit=5):
    for page in range(1, limit + 1):
        response = api(path + "?" + urlencode(dict(params or {}, per_page=100, page=page)))
        items = response[key] if key else response
        yield from items
        if len(items) < 100:
            return
    print("::notice::Report reached the page budget. Counts are a sample.")


def save(name, lines, summary=True):
    OUT.mkdir(exist_ok=True)
    text = "\n".join(lines) + "\n"
    (OUT / name).write_text(text, encoding="utf-8")
    if summary and os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as target:
            target.write(text[:60000] + "\n")


def clean(value):
    # Plain Markdown text only. Suppress links, HTML, mentions and workflow commands.
    return re.sub(r"[^\w .,/()+-]", " ", value or "")[:140].strip()


def titles(text):
    return [
        w
        for w in re.findall(r"[a-z0-9]+", text.lower())
        if w not in {"a", "the", "an", "bug", "feature", "request", "in", "on", "and", "to", "is"}
    ]


def duplicates(item, others):
    words = titles(item["title"])
    if len(words) < 3:
        return []
    matches = []
    for other in others:
        if item["number"] == other["number"] or "pull_request" in other:
            continue
        more = titles(other["title"])
        overlap = set(words) & set(more)
        if len(overlap) < 2:
            continue
        score = max(len(overlap) / len(set(words + more)), SequenceMatcher(None, words, more).ratio())
        if score >= 0.75:
            matches.append((round(100 * score), other["number"]))
    return sorted(matches, reverse=True)[:3]


def beginner(item):
    names = {label["name"].lower() for label in item["labels"]}
    if names & {
        "good first issue",
        "type: tracking",
        "priority: p1",
        "difficulty: hard",
        "security",
        "duplicate",
        "invalid",
    } or item.get("assignee"):
        return False
    if re.search(
        r"\b(auth|security|secrets?|tokens?|migration|payment|permissions?|credentials?)\b",
        item["title"],
        re.I,
    ):
        return False
    return bool(
        names & {"documentation", "difficulty: beginner-friendly", "type: testing"}
        or re.search(r"\b(typo|readme|spelling|example|tooltip)\b", item["title"], re.I)
    )


def risks(files, labels, truncated=False):
    findings = []
    paths = [p.lower() for f in files for p in (f["filename"], f.get("previous_filename", "")) if p]
    if any(
        re.search(
            r"auth|permission|credential|security|token|session|pairing|signing|"
            r"^\.github/|deploy|migration|(^|/)\.env|\.pem$|\.key$",
            p,
        )
        for p in paths
    ):
        findings.append("Sensitive files changed. Review permissions, credentials and trust boundaries.")
    if any(
        re.search(r"(?:^|/)(?:package-lock.json|cargo.lock|uv.lock|requirements.*txt)$", p) for p in paths
    ):
        findings.append("Dependency changes need supply-chain review.")
    if "breaking-change" in labels or any(
        f.get("status") in {"removed", "renamed"}
        and re.search(r"api|router|schema|protocol|commands?", f["filename"], re.I)
        or re.search(
            r"(?im)^[-](?:public |export |pub |def |class |@router\.)|^\+.*\bDROP (?:TABLE|COLUMN)\b",
            f.get("patch", ""),
        )
        for f in files
    ):
        findings.append("Possible breaking change. Check downstream callers and migration steps.")
    if any(
        re.search(
            r"(?im)^\+.*(?:pull_request_target|permissions:\s*write-all|"
            r"verify\s*=\s*false|shell\s*=\s*true|dangerouslySetInnerHTML|"
            r"(?:password|secret|api_key)\s*[:=]\s*['\"][^'\"]{8,})",
            f.get("patch", ""),
        )
        for f in files
    ):
        findings.append("Security-sensitive additions need review. Inspect the diff privately.")
    tests = any(
        re.search(r"(^|[/_.-])(tests?|spec|__tests__)([/_.-]|$)|tests?\.(swift|java|kt)$", p) for p in paths
    )
    if not tests and any(
        re.search(r"\.(js|jsx|ts|tsx|rs|py|swift|kt|java|go|sql|mjs|cjs)$", p) for p in paths
    ):
        findings.append("Code changed without a matching test file. Request verification evidence.")
    if truncated:
        findings.append("File list incomplete. Inspect the full diff.")
    return findings


def event():
    payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    is_pr = "pull_request" in payload
    item = payload["pull_request" if is_pr else "issue"]
    number = int(item["number"])
    root = f"repos/{REPO}"
    lines = [f"## Review notes for #{number}", ""]
    if is_pr:
        files = list(pages(f"{root}/pulls/{number}/files"))
        findings = risks(
            files, {label["name"] for label in item["labels"]}, item.get("changed_files", 0) > len(files)
        )
        if any("patch" not in f for f in files):
            findings.append("Patch unavailable for some files. Check binary or large changes manually.")
        lines += [
            f"{len(files)} files inspected by heuristic rules.",
            *[f"- {x}" for x in findings or ["No configured risk signals matched."]],
        ]
        if findings:
            print("::warning::PR risk signals found. See the review summary.")
    else:
        issues = pages(root + "/issues", {"state": "all", "sort": "updated"}, limit=2)
        matches = duplicates(item, issues)
        lines += [f"- Compare with #{n} ({score}% title similarity)" for score, n in matches]
        if beginner(item) and not matches:
            lines.append("- Consider the good first issue label after checking scope.")
        if len(lines) == 2:
            lines.append("No triage suggestions.")
        if REPO.split("/")[-1].lower() == "omnix" and not item["labels"]:
            kind = (
                "bug"
                if re.search(r"\b(bug|broken|crash|error)\b", item["title"], re.I)
                else (
                    "enhancement"
                    if re.search(r"\b(feature|request|enhancement)\b", item["title"], re.I)
                    else "needs-triage"
                )
            )
            ensure_core_labels(root, number, [kind])
    if (
        is_pr
        and REPO.split("/")[-1].lower() == "omnix"
        and payload["action"] in {"opened", "edited", "synchronize"}
    ):
        categories = {
            name for f in files for prefix, name in CORE_AREAS.items() if f["filename"].startswith(prefix)
        }
        existing = {label["name"].lower() for label in item["labels"]}
        wanted = (categories or {"needs-triage"}) - existing
        if wanted:
            ensure_core_labels(root, number, sorted(wanted))
    save("review.md", lines)
    # Only GitHub-confirmed first PRs. No recurring comments, mentions or automatic closures.
    if (
        is_pr
        and payload["action"] == "opened"
        and item.get("author_association") in {"FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER"}
        and item["user"]["type"] == "User"
        and os.getenv("WELCOME", "true") == "true"
    ):
        url = f"{root}/issues/{number}/comments"
        if not any(MARKER in (c.get("body") or "") for c in pages(url, limit=1)):
            api(
                url,
                {
                    "body": MARKER + "\nThanks for your first pull request! Please include how you tested "
                    "the change and any platforms you checked. A maintainer will review it here. "
                    "Keep credentials and private workspace data out of screenshots and logs."
                },
            )


CORE_AREAS = {
    "frontend/": "area: frontend",
    "backend/": "area: backend",
    "supabase/": "area: data",
    "docs/": "documentation",
    ".github/": "area: ci",
    "scripts/": "area: operations",
}


def ensure_core_labels(root, number, wanted):
    current = {x["name"].lower() for x in pages(root + "/labels")}
    for label in wanted:
        if label not in current:
            api(root + "/labels", {"name": label, "color": "1d76db"})
            time.sleep(1)
    api(f"{root}/issues/{number}/labels", {"labels": wanted})


def score(runs):
    attempts = [
        r for r in runs if r["conclusion"] in {"success", "failure", "timed_out", "startup_failure"}
    ]
    return (
        round(100 * sum(r["conclusion"] == "success" for r in attempts) / len(attempts))
        if attempts
        else None
    )


def ci(runs, jobs):
    groups = defaultdict(list)
    durations = defaultdict(list)
    for run in sorted(runs, key=lambda r: r["created_at"], reverse=True):
        name = clean(run["name"])
        groups[name].append(run["conclusion"])
        if run.get("run_started_at"):
            durations[name].append(elapsed(run["run_started_at"], run["updated_at"]))
    lines = [
        "## CI health",
        "",
        "| Workflow | Runs | Failures | Median elapsed | Latest streak |",
        "|---|---:|---:|---:|---:|",
    ]
    for name, results in groups.items():
        fails = {"failure", "timed_out", "startup_failure"}
        streak = next((i for i, r in enumerate(results) if r not in fails), len(results))
        typical = f"{statistics.median(durations[name]):.0f}s" if durations[name] else "unknown"
        lines.append(
            f"| {name} | {len(results)} | {sum(r in fails for r in results)} | {typical} | {streak} |"
        )
        if streak >= 2:
            print(f"::warning::Repeated failures in {name}")
    seconds = Counter()
    for job in jobs:
        if job.get("started_at") and job.get("completed_at"):
            seconds[clean((job.get("labels") or ["unknown"])[0])] += elapsed(
                job["started_at"], job["completed_at"]
            )
    lines += [
        "",
        "Runner time sampled from the latest 20 completed runs. Wall minutes exclude billing multipliers.",
    ]
    lines += [f"- {key} — {value / 60:.1f} minutes" for key, value in seconds.items()]
    return lines


def elapsed(first, last):
    return max(0, (datetime.fromisoformat(last) - datetime.fromisoformat(first)).total_seconds())


def roadmap(items, public):
    lines = ["# Public roadmap", ""]
    for issue in items:
        labels = {x["name"].lower() for x in issue["labels"]}
        if (
            public
            and issue["state"] == "open"
            and "pull_request" not in issue
            and "roadmap: approved" in labels
        ):
            lines.append(
                f"- [{clean(issue['title'])}](https://github.com/{REPO}/issues/{int(issue['number'])})"
            )
    return lines


def report(weekly):
    root = f"repos/{REPO}"
    runs = list(
        pages(root + "/actions/runs", {"created": f">={SINCE}", "status": "completed"}, "workflow_runs")
    )
    jobs = [
        j for run in runs[:20] for j in api(root + f"/actions/runs/{run['id']}/jobs?per_page=100")["jobs"]
    ]
    lines = [f"# {REPO} · last seven days", *ci(runs, jobs)]
    failed = [r for r in runs if r["conclusion"] in {"failure", "timed_out", "startup_failure"}]
    lines += ["", "### Recent failures"] + [
        f"- [{clean(r['name'])} run {r['run_number']}](https://github.com/{REPO}/actions/runs/{r['id']})"
        for r in failed[:12]
    ]
    releases = api(root + "/releases?per_page=10")
    stable = next((r for r in releases if not r["draft"] and not r["prerelease"]), None)
    if not stable:
        lines += ["", "No stable release in the last ten releases."]
    if stable:
        lines += ["", f"Latest stable release {clean(stable['tag_name'])} · {len(stable['assets'])} assets"]
        if not stable["assets"] or any(a["state"] != "uploaded" or not a["size"] for a in stable["assets"]):
            print("::warning::Latest release has empty or incomplete assets.")
    if weekly:
        items = list(pages(root + "/issues", {"since": SINCE, "state": "all", "sort": "updated"}))
        counts = defaultdict(Counter)
        for item in items:
            if not item.get("user") or item["user"]["type"] != "User":
                continue
            author = clean(item["user"]["login"])
            pr = item.get("pull_request")
            if item["created_at"] >= SINCE:
                counts[author]["PRs" if pr else "issues"] += 1
        for pr in pages(root + "/pulls", {"state": "closed", "sort": "updated", "direction": "desc"}):
            if pr["updated_at"] < SINCE:
                break
            if (pr.get("merged_at") or "") >= SINCE and (pr.get("user") or {}).get("type") == "User":
                counts[clean(pr["user"]["login"])]["merged"] += 1
        lines += [
            "",
            "## Contributor activity",
            "",
            "| Contributor | Issues opened | PRs opened | PRs merged |",
            "|---|---:|---:|---:|",
        ]
        lines += [
            f"| {u} | {c['issues']} | {c['PRs']} | {c['merged']} |" for u, c in sorted(counts.items())
        ]
        public = api(root)["visibility"] == "public"
        if public:
            approved = pages(root + "/issues", {"state": "open", "labels": "roadmap: approved"})
            public_lines = roadmap(approved, True)
            save("ROADMAP.md", public_lines, False)
            lines += ["", *public_lines]
        recent = [x for x in items if x["state"] == "open" and "pull_request" not in x]
        lines += ["", "## Triage suggestions for maintainers"]
        for issue in recent[:50]:
            matches = duplicates(issue, recent)
            if matches:
                lines.append(f"- #{issue['number']} resembles #{matches[0][1]}. Compare before closing.")
            elif beginner(issue):
                lines.append(f"- #{issue['number']} may suit a first contribution.")
    save("health.md", lines)


if __name__ == "__main__":
    if sys.argv[1] == "event":
        event()
    else:
        report(sys.argv[1] == "weekly")
