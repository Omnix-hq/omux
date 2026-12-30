# Publishing in-app updates

On update-enabled builds from v0.2.0, a new stable release triggers a desktop notification when permitted. The bottom-left download stays available until the update is ready. Save work before choosing **Install and Relaunch**.

- **Mac** — Open **Omux → Check for Updates…** or turn on **Automatically Download Updates**. Sparkle can finish a background update when you quit.
- **Windows and Linux** — Open **Updates** at the bottom left to check manually or enable background downloads. Omux checks at startup and every six hours while running. Automatic downloads do not force a restart.

Older builds without a compatible updater need one manual installation from the release page. Local test builds using a temporary key need a manual switch to production builds as well.

## Automatic desktop releases

A push to `main` can publish only when GitHub identifies a merged PR with that exact commit as its merge result. Direct pushes, documentation-only PRs (files under `docs/` or Markdown and reStructuredText files), and commits already included in a stable version tag are skipped. Protect `main` with required reviews and restrict changes to the release workflows and scripts.

Choose exactly one **Change type** in the PR description. To run the checks and merge without creating a version, tag, installer or release, also check **Skip release** under **Release**. The planner reads the PR description when the main workflow runs. Leave the selection in place for reruns. For older PRs, add this section before merging.

```markdown
## Release

- [x] `skip-release` Skip release
```

This option takes precedence over every version bump. Any editor of the PR description can change it, so reviewers should check it before merging. Maintainers can also apply the `skip-release` label independently. To publish normally, leave the box unchecked and remove that label. Manual version tags still create drafts. The first matching rule wins.

| Selection or label | Action |
| --- | --- |
| Checked **Skip release** or `skip-release` label | Skip publication |
| `breaking-change` | Increment major |
| `feature` or `enhancement` | Increment minor |
| `fix`, `bug`, or any other change | Increment patch |

The workflow starts from the highest stable version in the package manifest or Git tags. The queue serializes consecutive main runs. Each build uses the tested commit and changes versions only on the runners. GitHub generates notes and tags that commit when the complete verified bundle is uploaded. Only the final publication job uses repository contents write access to create a release. No personal access token is needed.

If a run fails, inspect the failed step and any incomplete draft before retrying. Rerun the full check workflow after fixing missing configuration. An existing tag blocks another release at that version. Do not move published tags or replace existing installers.

The [build workflow](../.github/workflows/build.yml) checks all platforms and pairing. The [release workflow](../.github/workflows/release.yml) checks that Security regressions and CodeQL passed for the same commit. It requires the existing Sparkle key pair, with `OMUX_UPDATE_PRIVATE_KEY` in Actions secrets and `OMUX_UPDATE_PUBLIC_KEY` in Actions variables. A missing key or an invalid signature stops publication.

On automatic releases the Apple Silicon ZIP uses ad hoc signing and has no Developer ID or notarization. The Windows setup EXE is unsigned by default. Release notes identify its signing status. Gatekeeper or SmartScreen may warn or block installation. Sparkle signatures and the signed desktop update manifest remain required. The Linux installer also has a detached Ed25519 signature in the adjacent `.run.sig` file. Use the trusted update public key and verify the base64 signature against the exact downloaded bytes.

[Get the Android app on GitHub](https://github.com/bibek200620/Omnix-App/releases/latest). Publication checks that the page opens and its release lists a nonempty production APK. Android packages stay in Omnix-App.

## Windows release signing

Leave the repository Actions variable `OMUX_WINDOWS_SIGNING` unset or set it to `unsigned` to publish the tested preview EXE without Azure. The release checks the installer hash, test report and `NotSigned` status. After completing the setup below, set the repository variable to `signed` to require Authenticode for automatic releases and manual tag drafts. In that mode missing configuration or failed signing stops publication. Other values fail planning. Local packages and PR previews stay unsigned. Signing applies to the downloadable NSIS setup EXE only. The existing desktop update signature remains separate.

1. Complete Microsoft Artifact Signing identity validation and create a **Public Trust** certificate profile. Assign the release identity the [Artifact Signing Certificate Profile Signer role](https://learn.microsoft.com/azure/trusted-signing/tutorial-assign-roles) scoped to that profile.
2. In GitHub, create the `windows-signing` environment in `Omnix-hq/omux`. Restrict deployments to protected `main` and protected release tags matching `v*.*.*`. Restrict who can create those tags and require a reviewer for signing if appropriate.
3. Configure a [federated identity for Azure login](https://github.com/Azure/login#login-with-openid-connect-oidc-recommended) with issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`, and the exact GitHub environment subject. The classic subject is `repo:Omnix-hq/omux:environment:windows-signing`. Use the repository's actual subject if immutable IDs or custom claims are enabled. No client secret or private signing key belongs in GitHub.
4. Set these **environment variables** under Settings → Environments → windows-signing.

| Variable | Value |
| --- | --- |
| `AZURE_CLIENT_ID` | Federated application or managed identity client ID |
| `AZURE_TENANT_ID` | Microsoft Entra tenant ID |
| `AZURE_SUBSCRIPTION_ID` | Subscription containing the signing account |
| `ARTIFACT_SIGNING_ENDPOINT` | Account's regional service endpoint, for example `https://eus.codesigning.azure.net/` |
| `ARTIFACT_SIGNING_ACCOUNT` | Signing account name |
| `ARTIFACT_SIGNING_PROFILE` | Public Trust certificate profile name |
| `WINDOWS_PUBLISHER_SUBJECT` | Exact full `SignerCertificate.Subject` from a known-good profile signature, including punctuation and case |

The release job checks the unsigned input against the installer test report, commit and checksum. A dedicated Windows runner uses [Microsoft Artifact Signing](https://github.com/Azure/artifact-signing-action) with SHA-256 and RFC 3161 timestamping. It never launches the installer. The report keeps the pre-signing digest in `testedUnsignedSha256`. The update feed, published checksums and report's `sha256` cover the signed bytes.

Run `pwsh -NoProfile -File Windows/scripts/test-signing.ps1` for the offline checks. For first deployment, verify the signed artifact from a manual draft on a clean Windows 11 machine using the [Windows download checks](../Windows/README.md#download-and-install). Confirm the certificate subject independently against the profile. Signing identifies the publisher and does not guarantee immediate SmartScreen reputation.

## Manual macOS previews

A manually pushed stable version tag creates a draft prerelease. Without a Developer ID certificate the Mac build remains ad hoc. To produce a notarized preview, configure the following repository secrets before pushing the tag.

| Secret | Value |
| --- | --- |
| `MACOS_DEVELOPER_ID_P12_BASE64` | Base64-encoded `.p12` export of the Developer ID Application certificate and private key |
| `MACOS_DEVELOPER_ID_P12_PASSWORD` | Password for that `.p12` export |
| `MACOS_NOTARY_KEY_BASE64` | Base64-encoded `.p8` App Store Connect team API key with access to notarization |
| `MACOS_NOTARY_KEY_ID` | ID of the API key |
| `MACOS_NOTARY_ISSUER_ID` | Issuer ID for the App Store Connect team |
| `OMUX_UPDATE_PRIVATE_KEY` | Text from Sparkle’s private key export, made with `generate_keys -x` |

Create and back up a dedicated EdDSA key with Sparkle’s `generate_keys` tool. Set the repository Actions **variable** `OMUX_UPDATE_PUBLIC_KEY` to the matching public key from `generate_keys -p`. Keep using the same Sparkle key and Developer ID identity for subsequent releases. Store the private key in the signing environment and a secure backup. [Sparkle signing guide](https://sparkle-project.org/documentation/#3-segue-for-security-concerns)

1. Tag the release to run the packaging workflow. With Apple credentials it signs and notarizes the Mac app. It generates and verifies `appcast.xml`, and builds and tests the Windows installer from the same tag. The draft contains all three desktop packages, the signed desktop manifest, the appcast, the Windows verification record, and checksums. The appcast points to the Mac ZIP for that specific tag. [Apple’s notarization guide](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
2. Test the download on a clean Mac. To test the update before exposing it to users, build a copy of the preceding release with an isolated HTTPS feed. Serve the candidate ZIP and a signed appcast that points to it on that HTTPS host. Verify the bottom-left download action, deferring, downloading, and relaunching before promoting the public draft.
3. When ready to offer the update to installed copies, open the GitHub release draft, confirm it contains `appcast.xml` and `omux-macos-arm64.zip`, clear **Set as a pre-release**, select **Set as the latest release**, and publish. The app checks `/releases/latest/download/appcast.xml` on the repository. Drafts and prereleases stay outside that feed. [GitHub release links](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)

For a build using your own HTTPS feed, supply the URL and key explicitly. Keep the build number increasing across releases. [Sparkle publishing guide](https://sparkle-project.org/documentation/publishing/)

```sh
OMUX_VERSION=0.2.0 OMUX_BUILD_NUMBER=2 \
  OMUX_CODESIGN_IDENTITY="Developer ID Application: Your Team" \
  OMUX_UPDATE_FEED_URL="$FEED_URL" OMUX_UPDATE_PUBLIC_KEY="$PUBLIC_KEY" \
  OMUX_UPDATE_REQUIRE_SIGNED_FEED=1 \
  ./scripts/build-app.sh release
```

### Repository ownership transfer

New release builds derive their feed URL from the current GitHub repository: `https://github.com/Omnix-hq/omux/releases/latest/download/appcast.xml`. Keep the original repository redirect, Developer ID identity, Sparkle key pair, bundle identifier and increasing build numbers. Before publishing an update, test an older installed update-enabled build against the redirected feed as well as the new feed. Do not re-sign or replace historical release assets simply because ownership changed.

For a custom feed, publish the signed appcast and the exact notarized ZIP it references at the configured HTTPS URLs.

## Windows and Linux

The workflow writes the selected version into the Windows and Linux package manifests and lockfiles on the runners. Both x64 builds embed the same `OMUX_UPDATE_PUBLIC_KEY` as the Mac build. The release workflow signs the version, names, lengths and SHA-256 hashes of both installers using `OMUX_UPDATE_PRIVATE_KEY`. Include `desktop-updates.json` alongside both installers in the same stable release. Clients verify the signature before downloading and recheck the installer before starting it. Keep the signing identity stable across releases.

On Linux test the installer as a normal desktop user, including a terminal, keyring access, notification, upgrade and restart. [Linux instructions](../Windows/README.md#linux-x64)

### Windows preview

Confirm the draft includes the Windows x64 setup executable and that its SHA-256 matches the corresponding line in `SHA256SUMS.txt`. Test install, launch, workspace restore, and uninstall on a clean Windows 11 x64 machine using the [Windows verification guide](../Windows/README.md#verify-the-preview). For signed installers, verify the Authenticode publisher and timestamp. For unsigned previews, confirm the release notes disclose this and the report shows `NotSigned`. The signed update manifest authenticates in-app downloads separately from Windows publisher signing.

## Mobile downloads

Omnix-App publishes the mobile app separately. [Get the Android app on GitHub](https://github.com/bibek200620/Omnix-App/releases/latest) and choose the Android APK under **Assets**. Open **Omux** inside the app to pair with your Mac.

When drafting an Omux release, the workflow looks up the current Omnix-App version and checks for an uploaded `omnix-android.apk` or `omnix-android-debug.apk`. The release notes show a version badge and link to the rolling latest-release page. Publish the APK on Omnix-App before preparing the Omux draft so the link leads to a downloadable app.

Omux release assets and checksums cover the desktop packages and their supporting files. The [standalone Android build](../Android/README.md) is available for local development and CI.

If you installed a standalone Omux APK from an older release, install Omnix separately and pair it with your Mac. The apps have different Android package IDs. Older standalone builds that require an exact pre-transfer GitHub asset URL may reject canonical post-transfer update metadata; use the documented Omnix App download path instead. Do not relax package-signature or checksum verification.

## iPhone

The source-build iPhone companion uses Xcode for installation. A public release would receive app updates through Apple distribution, such as the App Store or TestFlight.
