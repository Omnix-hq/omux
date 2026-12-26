# Engineering health

In **Actions**, select a workflow and open the run summary. For a fresh weekly report choose **Engineering health → Run workflow → main**. Download CI and contributor reports from **Artifacts → engineering-health**. On pull requests, Monday schedules and manual runs, download `documentation.md` from **Artifacts → documentation-health**. Reports and preview artifacts expire after 14 days.

| Workflow | When | Where to look |
| --- | --- | --- |
| Contributor welcome and review signals | Issue or main-branch PR activity | Review notes in the job summary |
| Engineering health | Daily and on demand | Failed runs, duration, latest failure streak, sampled runner minutes and release assets |
| Engineering health | Mondays and on demand | Contributor totals, issue suggestions and documentation review |
| Engineering health | PRs | Offline automation tests and local documentation links |
| Documentation previews | UI changes on PRs or main, Mondays and on demand | Download `documentation-previews` to review replacement PNGs |

## Triage

The event job uses trusted workflow code and GitHub metadata. It never checks out the PR head. Only this job in the new workflows can write issue metadata. On an opening event, it greets a human marked as a first-time contributor by GitHub, with a comment marker to avoid repeats. Set the repository variable `WELCOME_FIRST_PRS` to `false` to disable greetings.

Duplicate suggestions compare titles with up to 200 recently updated items. Maintainers decide whether to close an issue or apply `good first issue`. PR warnings flag sensitive paths, missing test files, dependency changes, potentially breaking edits and risky additions across up to 500 files. A human must review the full diff, including binaries. Sensitive patch text stays out of the summary.

The existing label workflow categorizes issues and PRs. Maintainers can add `roadmap: approved` to an open public issue to include its title and link in the generated `ROADMAP.md`. Remove the label to omit it from future reports. Past artifacts remain until they expire.

## Reading the numbers

The report covers seven days and samples up to 500 completed workflow runs. Median elapsed time runs from workflow start to its last update. Runner minutes add up recorded job durations for up to 100 jobs per run from the latest 20 runs. Parallel jobs count separately. Billing multipliers and invoice rounding are excluded. Contributor counts use human authors of opened issues and PRs and merged PRs, with a 500-item limit per list.

Check the latest stable release among the ten most recent releases for empty or incomplete assets. A successful metadata check cannot verify artifact signatures or installation.

Documentation checks scan tracked Markdown for missing local file targets. Monday and manual checks sample up to 20 HTTPS links from the reviewed host list. Redirect destinations, fragments and gated pages need a manual check. The last 500 Markdown commits supply the 180-day freshness reminder. Treat it as a review queue.

## Preview coverage

Builds the shared Windows/Linux Electron renderer and displays sample output in xterm with a simulated shell. The benchmark measures time to the first shell and retained JavaScript heap across five batches of terminal output. It does not launch the native macOS client. The check fails above 5 seconds to readiness or 16 MiB of retained heap growth. Profile repeated failures before treating them as leaks.

Review generated images before updating documentation. No workflow commits images, publishes a roadmap, merges a PR, or deploys a release. The screenshot and PR validation jobs have read-only repository access. Keep secrets out of all test fixtures.

Run the offline automation tests from the repository root with Python 3.12 or later.

```sh
python3 -B -m unittest discover -s .github/scripts -p '*_test.py'
python3 -B .github/scripts/docs_health.py
```
