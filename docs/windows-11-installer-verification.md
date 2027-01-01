# Windows 11 installer verification

[Issue #56](https://github.com/Omnix-hq/omux/issues/56) calls for an interactive run from a fresh Windows 11 x64 snapshot using a standard account. That run is pending. The workflow artifact and its Windows Server test record are verified below.

## Installer and hosted test record

| Field | Value |
| --- | --- |
| Workflow artifact | [`omux-windows-x64-preview-259-1`](https://github.com/Omnix-hq/omux/actions/runs/49991387384/artifacts/17086433592) |
| Installer | `omux-windows-x64-0.2.0-setup.exe` |
| Installer SHA-256 | `d88ef56703f6e8230ad54f3c45155553d40e189f08b1b06d584308604ce14dbf` |
| Build commit | `5a30b6268cefac5e84feb3a1ffb6cc8a8c847b7e` |
| Hosted test environment | Microsoft Windows Server 2025 Datacenter, build 26100, x64 |
| Installer signature status | `NotSigned`, as reported by the Windows runner |

The downloaded archive matched the GitHub Actions digest. The installer matched both `SHA256SUMS.txt` and the embedded `windows-verification.json`. The hosted installer test passed. [Windows installer job](https://github.com/Omnix-hq/omux/actions/runs/49991387384/job/154095629235)

## Expected behavior and results

| Step | Expected on Windows 11 x64 | Observed on the hosted runner |
| --- | --- | --- |
| Install | Run setup from the standard account. Record any prompt and whether installation completes. | Silent per-user setup succeeded. The Start shortcut and uninstall entry were registered. |
| Launch and open a project | Launch **Omux** through Start. Use **Open Folder…** to choose a disposable directory with spaces and Unicode, such as `Omux QA é`. | The test launched the shortcut target and loaded a seeded project under a temporary path with spaces and Unicode. PowerShell verified its working directory. |
| Use two panes | Run `Write-Output 'OMUX-PS'` in PowerShell. Open a Command Prompt split and run `echo OMUX-CMD`. Each pane should show its own result. | Native PowerShell and Command Prompt both returned their own markers. The test checked that the Command Prompt marker stayed out of PowerShell. |
| Relaunch | Choose **End sessions and quit**, then reopen from Start. Confirm the project, shell profiles, split size, and active pane. | Relaunch restored the two shell profiles, resized divider, and active Command Prompt pane. Both shells accepted new commands. |
| Uninstall | Use **Settings → Apps → Installed apps → Omux Windows Preview → Uninstall**. Verify the Start entry disappears. | The silent uninstaller removed the executable, Start shortcut, and uninstall registration. Workspace metadata and its backup were preserved. |

For the interactive run, record the Windows edition and build from `winver`, account type, VM snapshot, artifact name and installer hash. Record the observed result for each step and the text of any installation or startup prompts. The hosted test used silent setup and uninstall, so interactive prompts remain to be checked. [Windows first-use guide](../Windows/README.md#download-and-install)
