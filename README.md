<p align="center">
  <img src="docs/branding/omux-icon.png" width="108" height="108" alt="Omux app icon">
</p>

<h1 align="center">Omux</h1>

<p align="center">Terminal workspaces for macOS, Windows and Linux, with paired phone access.</p>

<p align="center">
  <a href="https://github.com/Omnix-hq/omux/actions/workflows/build.yml"><img alt="Build and test workflow" src="https://github.com/Omnix-hq/omux/actions/workflows/build.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Omnix-hq/omux/releases"><img alt="Omux release version" src="https://img.shields.io/github/v/release/Omnix-hq/omux?include_prereleases"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="https://omux.site">Website</a> ·
  <a href="#what-is-omnix">What is Omnix?</a> ·
  <a href="#quick-installation">Install</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#how-to-contribute">Contribute</a> ·
  <a href="#explore-omux">Features</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#terminal-commands">CLI</a> ·
  <a href="#build-and-release-automation">Build and release</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#community">Community</a>
</p>

<a id="part-of-the-omnix-ecosystem"></a>

## What is Omnix?

Omnix is a workspace for engineering teams to search technical documents, discuss decisions and track tasks. **Omux** is the desktop terminal in that ecosystem. Open a project folder, start a server in one pane and run tests in another. Local shells work without an account or a phone.

Run [Omnix CLI](https://omnix-cli.site) in an Omux shell and optionally link it to your [hosted workspace](https://www.omni-x.co.in/). Pair [Omnix App](https://github.com/Omnix-hq/Omnix-App) to check the same terminal from your phone. [Explore the ecosystem](https://www.omni-x.co.in/ecosystem).

[![Omux on Linux starts a local server, splits the terminal and shows a successful health check alongside the request log.](docs/screenshots/omux-demo.gif)](docs/screenshots/omux-demo.mp4)

[Watch the 15-second demo (MP4)](docs/screenshots/omux-demo.mp4) · [Try it yourself](#try-the-demo)

<a id="get-started"></a>

## Quick installation

[Latest published desktop release](https://github.com/Omnix-hq/omux/releases/latest) · [Get the Android app on GitHub][omnix-mobile-latest]

Choose your package from [Omux releases](https://github.com/Omnix-hq/omux/releases). Compare its SHA-256 checksum with the matching entry in the same release’s `SHA256SUMS.txt` before installing.

| Desktop | Package | Open your first project |
| --- | --- | --- |
| macOS 14+ · Apple Silicon | `omux-macos-arm64.zip` | Unzip, move **omux.app** to Applications, launch it and press **⌘O**. |
| [Windows 11 x64](Windows/README.md#download-and-install) | `omux-windows-x64-<version>-setup.exe` | Run the per-user installer, open **Omux** from Start and click the folder icon. Check the publisher and checksum before installation. Older previews are unsigned. |
| [Linux x64](Windows/README.md#linux-x64) · glibc, GTK 3, NSS | `omux-linux-x64-<version>.run` | As your regular user, run `sh` followed by the downloaded filename. Open **Omux** from Applications and click the folder icon. |

Choose a project folder. Press **⌘D** on Mac or **Ctrl+Shift+D** on Windows and Linux to open a second shell beside the first.

**Optional phone access** · [Get the Android app on GitHub][omnix-mobile-latest] ![Latest Omnix Android version][omnix-mobile-version]

On Android 8+ (ARM64), install the ARM64 APK and choose **Omux**. On iOS 17+, [build the iPhone app with Xcode](Mobile/README.md). Then [pair your phone](#connect-a-phone).

The 0.1.0 and 0.1.1 Mac downloads use ad-hoc signing and were released without notarization. [Omux release notes and checksums](https://github.com/Omnix-hq/omux/releases)

Starting with v0.2.0, update-enabled desktop builds announce new releases and keep a download button at the bottom left. Enable automatic downloads from the **Omux** menu on Mac or **Updates** on Windows and Linux. Save work before installing and restarting. [In-app updates](docs/app-updates.md)

[omnix-mobile-latest]: https://github.com/bibek200620/Omnix-App/releases/latest
[omnix-mobile-version]: https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.github.com%2Frepos%2FOmnix-hq%2FOmnix-App%2Freleases%2Flatest&query=%24.tag_name&label=Omnix%20Android

<details>
<summary>Build the Mac app from source</summary>

Use macOS 14+ and Xcode 26+ with Swift 6.2 or later.

```sh
git clone https://github.com/Omnix-hq/omux.git
cd omux
./scripts/build-app.sh
open dist/omux.app
```

Swift Package Manager fetches SwiftTerm and Sparkle. Use `./scripts/build-app.sh release` for an optimized build. See the [build and signing guide](docs/user-guide.md#build-and-run).

</details>

### Try the demo

The clip uses the Linux desktop preview with sample shell prompts. To repeat it, open a checkout of this repository in Omux. You only need Python 3 and curl.

1. In the first pane, run `python3 scripts/screenshot_demo.py`.
2. Split right with **Ctrl+Shift+D** on Linux or Windows, or **⌘D** on Mac.
3. In the new pane, run `curl -s http://127.0.0.1:8765/health | python3 -m json.tool`. In Windows PowerShell, use `curl.exe http://127.0.0.1:8765/health`.
4. Look for `"status": "ok"` beside a `GET /health` log entry with HTTP 200. Press **Ctrl+C** in the first pane to stop the server.

If port 8765 is busy, run the server with `--port 0` and use the port it prints. [More demo options](docs/screenshot-demo.md)

## Explore Omux

Run a server, inspect its web page and follow tests without losing your place in the shell. When you step away, a paired phone can show which pane needs you.

![A running Acme API in Omux alongside its response in the macOS browser](docs/screenshots/macos-workspace.jpg)

<table>
<tr>
<td width="40%" valign="middle">
<h3>Split panes</h3>
Keep a server running on the left. Press <kbd>⌘D</kbd> to start another shell on the right, then <kbd>⇧⌘D</kbd> to split it down. Each pane has its own tabs. Zoom a pane with <kbd>⌥⌘Return</kbd> and press again to restore the layout.
</td>
<td width="60%"><img src="docs/screenshots/split-workspace.svg" width="100%" alt="Layout guide with the two split boundaries marked in amber"></td>
</tr>
<tr>
<td valign="middle">
<h3>Surfaces and files</h3>
A tab can show a terminal, a web page or a file. Press <kbd>⇧⌘E</kbd> to show Files and select a text file. Save with <kbd>⌘S</kbd> and watch the server reload in the next pane.
</td>
<td><img src="docs/screenshots/macos-editor.jpg" width="100%" alt="Editor beside a running server with the Files panel open"></td>
</tr>
<tr>
<td valign="middle">
<h3>Shell prompt marks</h3>
When your shell emits OSC 133 prompt markers, the right edge shows where commands started. Click a mark or choose <b>Jump to Last Shell Prompt</b>. Use <kbd>⌘F</kbd> to find text in logs even without markers.
</td>
<td><img src="docs/screenshots/prompt-marks.svg" width="100%" alt="The middle prompt marker leads to the start of npm test"></td>
</tr>
<tr>
<td valign="middle">
<h3>Notifications</h3>
Leave a build running in another workspace. A bell flags the workspace when an alert arrives. Click it to return, or press <kbd>⌘I</kbd> to revisit previous alerts. Open <b>Notifications → Agent Inbox</b> for agent activity.
</td>
<td><img src="docs/screenshots/alerts.svg" width="100%" alt="A bell marks the API workspace while Website is active"></td>
</tr>
<tr>
<td valign="middle">
<h3>Omux on Android</h3>
The workspace overview shows four terminals at once. Choose a pane or open Inbox to see requests. In the terminal, tap the title for the folder, the panes icon to switch or the dots to wrap lines and copy output.
</td>
<td align="center"><img src="docs/screenshots/omux-panes.png" width="46%" alt="Omux Android sample workspace with four terminal states"> <img src="docs/screenshots/omux-terminal.png" width="46%" alt="Android terminal with shortcut keys and a command field"></td>
</tr>
</table>

The diagrams illustrate the controls. The Android screenshots use sample data from the development build. [Recreate the desktop demo](docs/screenshot-demo.md).

### Browser

While the [demo server](#try-the-demo) is running on Mac, press **⇧⌘L** to open a browser on the right. Enter `http://127.0.0.1:8765/` in the address bar. Reload the page and watch the request appear in the shell.

## 0.2 preview workflow

1. Open a repository. Use GitHub to browse issues, Changes to review a diff, or Omnix to share tasks, decisions and initiatives with Android.
2. On Mac, Windows and Linux, select **View Only**, **Strict Mode** or **Approve Mode** before pairing. **Current Workspace Only** works with all three. Open Received to locate transferred files.
3. In installed Windows and Linux previews, choose **Quit and keep sessions** to leave shells and agents running locally. Phone access stops. Reopen the same profile to reconnect. **End sessions and quit** stops the processes. Rebooting or stopping the helper ends continuity.

These features describe the development build. Check [published assets](https://github.com/Omnix-hq/omux/releases) before installing.

## Documentation

| I want to… | Read |
| --- | --- |
| Learn the desktop controls | [User guide](docs/user-guide.md) · [Windows and Linux](Windows/README.md) |
| Customize colors and fonts | [Terminal appearance](docs/terminal-appearance-import.md) |
| Connect a phone | [Pairing](docs/user-guide.md#pair-a-phone) · [Access away from home](docs/user-guide.md#access-away-from-home) |
| Review work remotely | [Codex decisions](docs/user-guide.md#review-codex-commands-away-from-your-computer) · [Linked spaces](docs/user-guide.md#link-an-omnix-space-to-a-project) |
| Build an integration | [Connection protocol](docs/terminal-connection-protocol.md) · [Local commands](docs/user-guide.md#local-command-line) |
| Understand updates | [Desktop distribution](docs/app-updates.md) · [Security policy](SECURITY.md) |

## Keyboard shortcuts

Mac defaults are below. Hold **⌘** to see hints. Use **Settings → Shortcuts** to change bindings, including shortcuts for splitting left or up.

| Area | Action | Keys |
| --- | --- | --- |
| Workspaces | New · Open folder · Switch to numbered workspace | ⌘N · ⌘O · ⌘1–9 |
| Workspaces | Edit details · Show sidebar | ⇧⌘R · ⌘B |
| Surfaces | Terminal tab · Browser tab · Close tab | ⌘T · ⇧⌘B · ⇧⌘W |
| Surfaces | Previous tab · Next tab | ⇧⌘[ · ⇧⌘] |
| Split panes | Right · Down · Zoom focused pane | ⌘D · ⇧⌘D · ⌥⌘Return |
| Split panes | Focus neighbor · Resize left, down, up or right | ⌥⌘Arrow · ⌃⇧H/J/K/L |
| Browser | Open in right split · Address · Reload | ⇧⌘L · ⌘L · ⌘R |
| Browser | Reload from origin · Actual size | ⌥⇧⌘R · ⌘0 |
| Notifications | Show terminal alerts | ⌘I |
| Find | Current tab · All terminals · Command palette | ⌘F · ⌥⌘F · ⇧⌘P |
| Terminal | Copy selection · Paste · Interrupt | ⌘C · ⌘V · ⌃C |
| Terminal | Reopen last closed terminal | ⇧⌘T |
| Windows | New window · Focus back · Focus forward | ⇧⌘N · ⌘[ · ⌘] |

On **Windows and Linux**, use **Ctrl+Shift+P** for commands, **Ctrl+Shift+T** for a tab, **Ctrl+Shift+D** to split right and **Ctrl+Shift+E** to split down. Use **Ctrl+Page Up / Page Down** to switch tabs. [Desktop preview guide](Windows/README.md)

## Terminal commands

New macOS shells in Omux provide `OMUX_CTL` and `OMUX_TERMINAL_ID`. Run these inside one of those shells.

```sh
"$OMUX_CTL" ping
"$OMUX_CTL" workspaces
"$OMUX_CTL" terminals
"$OMUX_CTL" split right
"$OMUX_CTL" browser list
"$OMUX_CTL" notify "$OMUX_TERMINAL_ID" "Build finished"
"$OMUX_CTL" sidebar progress 0.5 "Running tests"
"$OMUX_CTL" sidebar clear-progress
"$OMUX_CTL" --help
```

Use `events` to watch updates until you press Control-C. Use `screen <terminal-id>` to read a terminal or `input <terminal-id> <text>` to send text. Check the target ID first. Screen output can include credentials. [Full command syntax](Sources/OmuxControl/main.swift)

## Organize terminal workspaces

On Mac, automatic names follow the focused local terminal’s repository, including linked worktrees. Duplicate names get numbers in creation order. A custom name takes priority. Closing a workspace with a detected job or open agent asks for confirmation. Drag to select output and press Command-C to copy while the terminal updates.

After a local rebuild, macOS may ask for Keychain access to restore your saved sign-in. Verify the app before granting access.

Command-Q waits for an in-progress session refresh and retries a pending Keychain save. If saving fails, cancel quitting and choose **Account → Save Sign-In Again**. Quitting ends live mobile connections. **Sign Out** removes the saved account.

On Mac and Windows, choose **Received** to copy a path or reveal a file. **Open** previews supported files in the right panel. Double-click the filename to rename it in place. **Delete** asks before moving the file to Trash or the Recycle Bin. Clearing history keeps the files. The phone retains the original transfer path after desktop changes. On Android, open **Sessions → Sent files** or **Options → Sent files** inside a terminal. Select a file and choose **Copy path** or, inside a writable terminal, **Paste in terminal**. Review the pasted path before pressing Enter. The phone list is scoped to the current account and computer pairing. Pairing again with a new QR code can start a new list.

Each list keeps up to 200 recent paths from confirmed transfers. Upload saves to the active terminal directory or the existing subfolder you select. Temporary attachments use a private omux-mobile folder under the Mac temporary directory and last up to 15 minutes while access remains active. Clearing history on one device leaves files and the other device’s list untouched.

On Mac, open the listening ports menu and share a port with paired phones. On Android, open the terminal’s dots menu, choose **Phone previews** and select the shared port. Stop sharing from the same Mac menu.

On Android, choose **Save and paste** to insert the saved Mac file path into the active terminal without pressing Enter. Check the path and add instructions before submitting to an agent that can read the file. Choose **Save only** to store the file without changing terminal input. The confirmation shows the final Mac path. Shared phone previews support local servers on IPv4 and IPv6 loopback. Share the port again after restarting Omux.

On Mac, right-click a workspace in the sidebar to rename it or move it up or down. The sidebar shows activity, the folder and available Git details. The paired phone and `omuxctl workspaces` follow the Mac sidebar order, including pinned workspaces, as soon as the workspace window appears. Updated clients and hosts accept files, photos and videos up to 64 MB each in writable local terminals.

The [Windows preview](Windows/README.md#start-a-workspace) saves workspace names and order locally. Builds with **Mobile access** can pair one Android phone per session, share a development server and receive uploads. See [Windows setup](Windows/README.md#connect-android-to-windows).

## Agent tools in local preview builds

Open the command palette with **Cmd+Shift+P** on Mac or **Ctrl+Shift+P** on Windows and Linux. In the workspace folder, save an optional `omux.json` file with single-line commands.

```json
{"commands":[{"name":"Tests","command":"npm test"}]}
```

Choose **Project · Tests**, review the text and destination, then choose **Insert**. Omux does not press Return. Only insert commands into a clean shell prompt in a project you trust. Configuration files are limited to 64 KiB and the first 48 entries.

- **Attention**. On Mac, the left sidebar shows a bell and alert summary beside the workspace. Visiting that workspace or clicking its terminal clears its unread indicator. Notifications keeps the history. On Windows and Linux, select a workspace to clear its badge and open the toolbar bell for recent alerts. Automatic alerts cover requests for input and errors. Background terminal bells are optional.
- **Explain a command**. Choose **Explain** on a desktop Codex permission prompt or select command text in a terminal. On Android, tap **Review request** for a supported prompt. Open **Show command** to inspect the text behind the explanation. [How command review works](docs/user-guide.md#understand-a-command-before-you-approve-it)
- **Claude Code Teams**. Choose this palette action in a local terminal. On Mac you can also run `omuxctl claude-teams`. This starts Claude Code in its experimental in-process teammate mode. Claude Code must be installed. Teammates share the lead terminal.
- **Appearance**. Use **Use Ghostty** in Mac terminal settings, or the Ghostty command for this session on Windows and Linux. These read supported colors and font settings from `~/.config/ghostty/config`. Mac also offers opt-in Metal rendering for new SwiftTerm views.
- **Review on Mac**. Choose **Changes** in the workspace sidebar. Switch between staged and unstaged files, select a file, and use the comment icon beside a diff line. Open **Review History** to see the file and diff line for new comments. Review is limited to the first 256 KB. Use **Agent** to prepare a prompt for your coding agent. Check it for private information before sharing. **Pull Request Status** shows failed checks and PR feedback. On Windows and Linux use **Git · Review** for temporary notes.
- **Commit and publish on Mac**. Stage files in GitHub Desktop first. Choose **Changes → Commit** to review all staged files in this repository, even when viewing a single file. Paste an agent draft or enter your own title and description. Confirm to commit locally. Publish or push your branch yourself in GitHub Desktop. Choose **Changes → Draft PR** to compare that published branch with the repository default branch, then confirm to create a draft on GitHub. Omux does not push the branch. Sign into the GitHub CLI with `gh auth login` for GitHub actions.
- **Windows and Linux**. The sidebar includes GitHub, Changes and Omnix work lists. Strict Mode pauses phone control every 30 minutes for an Omnix email code on the desktop. In installed builds, choose **Quit and keep sessions** to exit the desktop and phone access while a local helper keeps shells and agents running. Reopen Omux to reconnect, or choose **End sessions and quit** to stop the shells. See the [desktop guide](Windows/README.md#agent-preview-on-windows-and-linux).
- **Tasks on Mac**. Click **GitHub** in the sidebar to open issues for the current repository. Select All, Open or Closed, load more results and filter loaded pages by title or number. Choose a folder for a workspace or review an agent prompt.
- **Omnix**. Open Omnix from the Mac sidebar with your signed-in Omnix account. Pick a workspace or subspace and browse Tasks, Decisions or Initiatives. Filter by title or choose Assigned to me for tasks. Click a title to open it in Omnix or choose Workspace on a task to start work in a local folder.
- **Background approvals**. On an unlocked Mac, Omux brings one-time phone approval requests forward even when another app is active. Inspect the terminal and action before choosing Allow once. Return denies the request, and unanswered prompts expire after 90 seconds. Locked sessions remain suspended.
- **Paired Android review**. In **GitHub**, **Omnix** or **Changes**, select **Share with phone**. Check the content before sharing. The selected diff or filtered results become readable for ten minutes by all currently paired phones authorized for this workspace. Stop sharing to prevent future reads. Existing copies remain on devices. On Android, choose **Review** on the workspace and select GitHub, Omnix or Changes. To update the snapshot share again on Mac and refresh on Android. A writable device can send text from Changes. In the corresponding Mac commit or draft PR editor choose **Import phone draft** and review before confirming. Resharing Changes or expiration clears pending drafts.
- **Design Mode**. In a nonprivate Mac localhost browser tab choose **Design Mode · Pick Element**. In Windows or Linux Web Preview choose **Pick**. Select an element, check the selector, filtered markup and computed styles for private content, then copy. Escape cancels.
- **History on Mac**. Open Browser Bookmarks → History to load a Chrome history export, Firefox session JSON or newline-separated URLs into one new tab. Up to 40 HTTP(S) entries are kept without queries or fragments. This does not restore logins or read installed browser profiles.

## Workflows

| What you want to do | How it works |
| --- | --- |
| Keep related work together | Open a workspace for a project, split the terminal with **⌘D**, and add browser or editor tabs. |
| Review a local web app | Run the server in a terminal, then open its localhost URL in the workspace browser. |
| Return to a running session | Quit and reopen Omux to reattach to a live shell and recover recent output. Sessions last until the shell exits or the Mac restarts. |
| Work on a remote project | Use **File → Connect a Workspace** for SSH, local tmux, or tmux over SSH. |
| Work with Git or Codex | Inspect changes and pull request status, or drop an image into a local Codex session. |
| Connect your own tools | Use `omuxctl` to list workspaces, control panes, or send a notification. |

[Desktop controls](docs/user-guide.md#desktop-controls) · [Native windows and remote workspaces](docs/user-guide.md#native-windows-and-remote-workspaces) · [Local command line](docs/user-guide.md#local-command-line)

### Connect a phone

1. Sign in and open **Mobile Access & Devices** on the Mac. Enable sharing. Choose a network reachable by the phone and create a short-lived invitation.
2. In Omnix on Android, choose **Omux → Add device**. Scan the QR, choose a saved photo or paste the pairing link. Confirm the phone’s code on the computer.
3. Choose a workspace and tap a terminal. Scroll up to read history, long-press to select text and tap **↓** to return to live output.

For connections away from home, enable **Built-in Tailscale while Omux is open** in the Mac menu and **Built-in Tailscale while Omnix is open** in Android’s Omux account settings. Sign in to the same private network. Choose the Mac’s built-in address before pairing. The optional helper handles Omux traffic only. Pairing, access permissions and trust remain separate. Keep the computer awake and unlocked. [Network setup and fallbacks](docs/user-guide.md#access-away-from-home)

See the [Android helper build instructions](Android/README.md#optional-built-in-networking).

## Architecture

A workspace groups panes and tabs around a project folder. On macOS, the Swift app draws the terminal with SwiftTerm. A separate `omux-pty` process owns the shell’s pseudoterminal (PTY), so closing the app can leave the shell running. On the next launch, Omux reconnects and replays recent output.

The Windows and Linux previews share an [Electron interface](Windows/src/renderer.js) with xterm.js. In installed builds, **Quit and keep sessions** leaves a [local session host](Windows/src/session-host.cjs) running so the same profile can reconnect.

### macOS session and control paths

```mermaid
flowchart LR
    Shell["Shell or CLI program"] <-->|"PTY input and output"| Host["Omux PTY helper"]
    Host <-->|"Live stream and replay"| Desktop["Omux on macOS"]
    Desktop <-->|"Local control socket"| CLI["omuxctl"]
    Desktop <-->|"Paired TLS · terminal input and output"| Phone["Android or iPhone"]
    Desktop -->|"Optional sign-in and device registration"| Directory["Omnix / Supabase"]
    Phone -->|"Optional account discovery"| Directory
```

`omuxctl` sends local commands to the desktop over a socket. [Omnix CLI](https://github.com/Omnix-hq/Omnix-CLI) runs inside a shell like other terminal programs.

Account discovery lists available Macs. Pairing is confirmed on the Mac, and each phone authenticates with its own device key. Terminal traffic goes directly between the Mac and phone.

| Component | Source |
| --- | --- |
| macOS workspace and terminal view | [Sources/Omux](Sources/Omux) |
| Persistent terminals and local controls | [Sources/OmuxPTY](Sources/OmuxPTY), [Sources/OmuxControl](Sources/OmuxControl) |
| Session transport and account integrations | [Sources/OmuxSessions](Sources/OmuxSessions), [Supabase](supabase) |
| Desktop previews | [Windows and Linux](Windows) |
| App-only Tailscale transport | [NetworkHelper](NetworkHelper) |
| Mobile companions | [Omnix-App](https://github.com/Omnix-hq/Omnix-App), [standalone Android](Android), [iPhone](Mobile) |

### From a terminal prompt to a phone decision

```mermaid
sequenceDiagram
    participant T as Terminal
    participant O as Omux desktop
    participant P as Paired Android
    T->>O: Command requires review
    O->>P: Current prompt and review details
    P->>P: Verify user on first use or after idle
    P->>O: Decision for this request
    alt Trusted, allowed and still current
        O->>T: Apply this decision once
    else Expired, changed or outside grant
        O-->>P: Refresh or review on desktop
    end
```

## Build and release automation

```mermaid
flowchart LR
    PR["Pull request, main push, or manual run"] --> CI["Build and test"]
    CI --> Mac["Build and test macOS app"]
    CI --> Win["Build and test Windows x64 installer"]
    CI --> APK["Build Android debug APK and run unit tests"]
    CI --> iOS["Build iPhone app for Simulator"]
    CI --> Pair["Check pairing with Omnix App"]
    CI --> Gate["Merged into main, eligible, security checks passed"]
    Gate --> Version["Select next version from PR labels"]
    Version --> Pack["Build Mac, Windows and Linux packages"]
    Pack --> Verify["Verify installers, update signatures and checksums"]
    Mobile["Latest Omnix-App production APK"] --> Verify
    Verify --> Publish["Publish GitHub release for tested commit"]
    Tag["Manual version tag"] --> Draft["Draft prerelease"]
```

| Workflow | Trigger | Output |
| --- | --- | --- |
| [Build and test](.github/workflows/build.yml) | Pull requests, pushes to `main`, or manual run | macOS app and Swift tests, Windows x64 installer and verification record, [iPhone simulator build](Mobile/README.md#simulator-build), Android debug APK and unit tests, and Omnix App pairing compatibility |
| [Security regressions](.github/workflows/security-regressions.yml) | Pull requests, pushes to `main`, or manual run | Account-isolation SQL tests and offline push delivery tests |
| [Dependency review](.github/workflows/dependency-review.yml) | Pull requests | Blocks new dependencies with moderate or higher known vulnerabilities |
| [CodeQL](.github/workflows/codeql.yml) | Pull requests to `main`, pushes to `main`, weekly, or manual run | Swift, Java/Kotlin, and JavaScript/TypeScript code scanning |
| [Desktop releases](.github/workflows/release.yml) | Eligible PR merged into `main` or manual version tag | Check **Skip release** in the PR to merge without publishing. Automatic releases include an ad hoc Mac ZIP, tested Windows installer (unsigned by default), signed Linux installer, signed update feeds and checksums. Manual tags create drafts. See [release labels and signing](docs/app-updates.md#automatic-desktop-releases). |

For a local iPhone build, follow the [manual simulator build instructions](Mobile/README.md#simulator-build).

For new, attested Omux Mac ZIPs, use `gh attestation verify <file> --repo Omnix-hq/omux`. For an older attestation, verify against its original signing repository and provenance; the repository transfer does not re-sign existing archives. Ad-hoc previews without attestations must be checked against their published checksums. Use the checksums published with the [Omnix-App release][omnix-mobile-latest] to verify its APK.

## Nightly builds

There is no scheduled public nightly channel in this checkout. For the latest tested changes, check [main branch builds](https://github.com/Omnix-hq/omux/actions/workflows/build.yml?query=branch%3Amain) and follow the [source build instructions](#quick-installation) at the revision you want. For packaged downloads, use [Releases](https://github.com/Omnix-hq/omux/releases).

## Project activity

[![Release asset downloads](https://img.shields.io/github/downloads/Omnix-hq/omux/total?label=asset%20downloads)](https://github.com/Omnix-hq/omux/releases)
[![Last commit](https://img.shields.io/github/last-commit/Omnix-hq/omux/main)](https://github.com/Omnix-hq/omux/commits/main/)
[![Contributors](https://img.shields.io/github/contributors/Omnix-hq/omux)](https://github.com/Omnix-hq/omux/graphs/contributors)

[Weekly commits](https://github.com/Omnix-hq/omux/graphs/commit-activity) · [Contributor graph](https://github.com/Omnix-hq/omux/graphs/contributors) · [Repository pulse](https://github.com/Omnix-hq/omux/pulse)

These GitHub numbers describe repository activity. A download counts an asset transfer. One person can download several assets or versions.

## FAQ

### Is Omux free? Can I use or customize it?

Yes. The source is [MIT licensed](LICENSE). You can use, modify and distribute it with the required license notice. Hosted Omnix plans and third-party agent subscriptions are separate. For everyday customization, start with **Settings → Terminal** and **Settings → Shortcuts**.

### Are my sessions saved?

On Mac, quitting saves the layout and detaches running shells. Open Omux again to reattach while the shell is alive. Closing a tab and ending its terminal are [different actions](docs/user-guide.md#close-reopen-and-end-a-terminal). In installed Windows and Linux previews, choose **Quit and keep sessions**. A reboot ends live processes. Save edited files before leaving.

### Do I need an account or a phone?

Local terminal work is available without pairing. Sign in to Omnix for account features and mobile sharing. Start with view-only access if you just want to check progress.

### Can I use SSH, tmux and coding agents?

On Mac, choose **File → Connect a Workspace** for SSH or tmux. Run the installed CLI in the shell. Agent-specific features such as approval cards depend on the integration. [Agent commands and hooks](#agent-tools-in-local-preview-builds)

### Why does the desktop still ask me to approve something?

On Mac, Strict Mode pauses control for verification every 30 minutes. Approve Mode allows control for the selected duration without repeat Mac checks. Turn on **Allow Agent Approvals** separately for supported Codex decisions. [Set up phone review](docs/user-guide.md#review-codex-commands-away-from-your-computer)

### How can I support Omux?

Try the demo, share reproducible feedback with private output removed, improve this guide or [contribute a patch](CONTRIBUTING.md). Send sensitive findings through the [private reporting process](SECURITY.md).

## How to contribute

1. Choose a [good first issue](https://github.com/Omnix-hq/omux/labels/good%20first%20issue) and check for an existing pull request. Comment with what you can test.
2. Branch from `main` unless the issue names a different base. Use the [component map](#architecture) to find the relevant code.
3. Make one focused change. Follow the [build and test guide](CONTRIBUTING.md#build-and-test) for the affected platform and add a regression test for a bug when coverage is missing.
4. Link the issue in your pull request, select **one** change type in the [template](.github/pull_request_template.md), and list the checks you ran. Use sample data for screenshots.

For a first contribution without a phone or hosted service, try the [local demo](#try-the-demo) and improve its instructions. On a Mac with the [build prerequisites](CONTRIBUTING.md#build-and-test), run the loopback tests with `swift test --build-system native --filter MacTerminalConnectionTests`.

Read the [contributing guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities [privately](SECURITY.md).

## Community

- **Ask a question** in [GitHub Discussions Q&A](https://github.com/Omnix-hq/omux/discussions/14).
- **Propose a decision** in the [project decision log](https://github.com/Omnix-hq/omux/discussions/13). Include the problem, proposed behavior, trade-offs, and verification.
- **Pick an issue** from the [contributor backlog](https://github.com/Omnix-hq/omux/issues) and follow [How to contribute](#how-to-contribute).
- **Report a vulnerability privately** using the [security policy](SECURITY.md).

## Thanks to our contributors

Thanks to everyone who has contributed a merged pull request to Omux.

[View contributor credits and merged PR totals](https://github.com/Omnix-hq/omux/blob/contributor-credits/CONTRIBUTORS.md).

## License and credits

Omux is available under the [MIT License](LICENSE). The macOS terminal uses [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm).

### v0.2.0 security and distribution

On Mac, select **Account** to open the Omnix sign-in page in your default browser. Choose Google or verify an existing account by email code. If you close the tab, select **Account → Reopen Sign-In Page** while sign-in is pending. After verification, Omux returns to the foreground. **Create an account** opens registration in a separate tab. For Google, allow the Supabase callback `app.omux.desktop://auth/callback/*`. On Windows and Linux, use the email code under **Account**. A desktop account alone does not authorize a phone. Keep access view-only unless you need to send input.

On Mac, choose **Current Workspace Only** to limit which terminals a phone can reach. Select **View Only** to read output, **Strict Mode** to verify on the Mac every 30 minutes or **Approve Mode** for uninterrupted control until the timer ends. For either control mode choose a preset or enter 1–1,440 minutes. After expiry, use **Paired Phones** to restart control with Mac authentication. Agent approvals start off on restart.

In the standalone Android and iPhone companions, choose **Queued questions** while Codex is waiting for an answer. Use biometrics to unlock terminal input and tap again to send. Press Return to submit. For command decisions, use Omux in the Omnix app.

A writable terminal runs commands with your desktop permissions. Limiting the workspace filters terminals and shared content. It does not sandbox shell commands. Biometric checks happen on the phone, so only pair a device you trust. On Mac, **Allow Agent Approvals** enables supported Codex command decisions. Sign-in and unsupported requests stay on the computer. **End Control Now** makes the phone read-only. Locking the Mac ends control and interrupts the connection. Revoke the pairing to remove access. Running jobs continue. On Windows and Linux, use **Allow Agent Approvals** in [Mobile access](Windows/README.md#connect-android-to-windows). Restarting control requires an Omnix email code on the desktop.

Standalone downloads use the in-app update mechanism. Managed builds use Microsoft Store or APT for updates. [Store and Debian packaging](Windows/README.md#managed-distribution)
