import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import docs_health
import insights


class IntelligenceTests(unittest.TestCase):
    def test_triage_is_advisory_and_ignores_pull_requests(self):
        issue = {"number": 3, "title": "Fix spelling in setup example", "labels": []}
        self.assertTrue(insights.beginner(issue))
        self.assertFalse(insights.beginner(dict(issue, title="Fix auth token example")))
        self.assertEqual(
            insights.duplicates(
                issue, [issue, dict(issue, number=4), dict(issue, number=5, pull_request={})]
            ),
            [(100, 4)],
        )

    def test_risks_never_echo_patches(self):
        files = [{"filename": "auth.py", "patch": "-def login():\n+password='synthetic123'"}]
        report = " ".join(insights.risks(files, [], truncated=True))
        for flag in ["Sensitive", "Security", "breaking", "without", "incomplete"]:
            self.assertIn(flag, report)
        self.assertNotIn("synthetic123", report)
        self.assertEqual(insights.risks([*files, {"filename": "tests/auth.py"}], [])[-1][:8], "Security")

    def test_roadmap_requires_public_open_issue_and_explicit_approval(self):
        item = {
            "number": 7,
            "title": "Design @foo <img>",
            "labels": [{"name": "roadmap: approved"}],
            "state": "open",
        }
        items = [item, dict(item, state="closed"), dict(item, labels=[]), dict(item, pull_request={})]
        self.assertEqual(len(insights.roadmap(items, False)), 2)
        public = insights.roadmap(items, True)
        self.assertEqual(len(public), 3)
        self.assertNotIn("@", public[-1])
        self.assertNotIn("<", public[-1])

    def test_welcome_only_once_and_never_for_bots(self):
        pr = {
            "number": 5,
            "labels": [],
            "author_association": "FIRST_TIME_CONTRIBUTOR",
            "user": {"type": "User"},
        }
        payload = {"action": "opened", "pull_request": pr}
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(insights, "REPO", "org/repo"),
            patch.object(insights, "save"),
            patch.object(insights, "api") as api,
            patch.object(insights, "pages", return_value=[]) as pages,
        ):
            path = Path(folder) / "event.json"
            with patch.dict(os.environ, GITHUB_EVENT_PATH=str(path), WELCOME="true"):
                path.write_text(json.dumps(payload))
                insights.event()
                api.assert_called_once()
                pages.side_effect = [[], [{"body": insights.MARKER}]]
                insights.event()
                pages.side_effect = None
                pr["user"]["type"] = "Bot"
                path.write_text(json.dumps(payload))
                insights.event()
                api.assert_called_once()

    def test_runner_minutes_and_score(self):
        run = {"name": "unit", "conclusion": "failure", "created_at": "2026-01-03"}
        self.assertIsNone(insights.score([dict(run, conclusion="skipped")]))
        self.assertEqual(insights.score([run, dict(run, conclusion="success")]), 50)
        job = {
            "labels": ["ubuntu"],
            "started_at": "2026-01-01T12:00:00Z",
            "completed_at": "2026-01-01T12:01:30Z",
        }
        with patch("builtins.print") as warning:
            report = insights.ci([run, run], [job])
            warning.assert_called_once()
        self.assertIn("1.5 minutes", report[-1])

    def test_docs_ignore_code(self):
        self.assertEqual(
            docs_health.links("[guide](doc.md) `[example](skip.md)`\n```\n[a](b)\n```"), ["doc.md"]
        )

    def test_weekly_public_and_private_reports(self):
        issue = {
            "number": 41,
            "state": "open",
            "title": "Example issue",
            "created_at": insights.SINCE,
            "labels": [{"name": "roadmap: approved"}],
            "user": {"type": "User", "login": "someone"},
        }
        pr = dict(
            issue,
            number=43,
            merged_at=insights.SINCE,
            updated_at=insights.SINCE,
            pull_request={"url": "pr"},
        )
        for visibility in ("public", "private"):

            def routes(path):
                if "/actions/runs?" in path:
                    return {"workflow_runs": []}
                if "/releases?" in path:
                    return []
                if "/issues?" in path:
                    return [issue, pr]
                if "/pulls?" in path:
                    return [pr]
                return {"visibility": visibility}

            with (
                tempfile.TemporaryDirectory() as folder,
                patch.object(insights, "OUT", Path(folder)),
                patch.object(insights, "api", routes),
                patch.dict(os.environ, GITHUB_STEP_SUMMARY=""),
            ):
                insights.report(True)
                self.assertEqual((Path(folder) / "ROADMAP.md").exists(), visibility == "public")
                report = (Path(folder) / "health.md").read_text()
                self.assertIn("| someone | 1 | 1 | 1 |", report)
                self.assertEqual("Example issue" in report, visibility == "public")

    def test_core_only_applies_missing_labels(self):
        pr = {"number": 5, "labels": [{"name": "area: backend"}]}
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(insights, "REPO", "org/Omnix"),
            patch.object(insights, "save"),
            patch.object(insights, "ensure_core_labels") as assign,
            patch.object(insights, "pages", return_value=[{"filename": "backend/tests/app.py", "patch": ""}]),
        ):
            path = Path(folder) / "event.json"
            with patch.dict(os.environ, GITHUB_EVENT_PATH=str(path)):
                for _ in range(2):
                    path.write_text(json.dumps({"action": "edited", "pull_request": pr}))
                    insights.event()
                    pr["labels"] = []
                assign.assert_called_once_with("repos/org/Omnix", 5, ["area: backend"])
