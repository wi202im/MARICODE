# Maricode

A Mac workspace for Claude, Codex and Gemini (Antigravity) coding sessions, with a remote web client.

**Maricode 1.4.11** [Download the Apple Silicon Mac DMG](https://github.com/wi202im/MARICODE/releases/download/v1.4.11/MARICODE-1.4.11-arm64.dmg) or see the [release notes, sources and checksums](https://github.com/wi202im/MARICODE/releases/tag/v1.4.11). HAPI 0.37.2 and Node are included.

**AI conversation mode** now remembers your choice across restarts. After upgrading, open **이 Mac의 설정… → 음성 및 대화 → AI 대화 모드**, select Codex or Gemini and click **구독 확인 후 켜기** once. The button returns on the Mac and remote web clients after the same account and CLI connection are verified. The microphone stays off and each new conversation starts empty. Dictation remains available while verification is pending or if it fails.

**Access in 1.4.11** New sessions, including handoffs, start with per-tool approvals skipped. An agent can edit files and run commands without prompting. To require review, change Access in the composer before sending the first instruction. Existing and imported sessions keep their access settings.

In Claude and Codex sessions, the development version uses `#` to reference another conversation and `@` to select a file. Click a conversation name in the draft to open it. The published 1.4.11 build uses `@` for both. The sidebar shows who is waiting and who is working. Registered projects can share runners, and branch changes check for active work across runners.

The development version also lets you draft a delegation by voice, see replies and outstanding requests in the current conversation, and prepare a comparison of two conversations. Choose a summary, continuation, code review, independent check, or troubleshooting when handing off to another agent. Review the draft and access settings before sending. These voice commands require an updated Mac host.


App, menu and Dock names use **Maricode**. The title bar shows the running version. The update window also shows the installed Mac app version. HAPI corresponding source is provided as a separate release attachment, with licenses and notices retained inside the app.

## What it does

- Organize projects, workspaces and AI sessions in one window. A sole default workspace shows its sessions directly under the project; additional workspaces keep their location groups.
- Work directly in an existing folder or choose a Git branch/worktree. Start a general conversation without choosing a project; its CLI working folder is managed separately by the app.
- Default new sessions to the most recent AI in the same workspace, carrying over supported model/reasoning settings without copying approval grants.
- Import selected local Claude Code or Codex conversations for the project, preserve the originals and automatically resume the copied native session through HAPI.
- Read conversations, tool activity and file changes; answer questions and approval requests near the composer.
- Connect each AI to its existing official CLI settings and login; no app-owned AI account copies are created.
- Inspect Git diffs, hand recent conversation text to another AI as a draft, or branch supported Codex conversations at a message.
- See the selected session’s subscription limits in Session Info. Gemini shows current quotas, Codex shows its latest local record, and Claude shows limit warnings received in the conversation.
- Use model/reasoning/access controls, supported Codex Fast/plan options, context usage, command/skill suggestions, conversation search and in-app turn alerts.
- Connect another device with a short-lived one-time code, without putting a long-lived token in a URL.
- Attach files or paste images/Finder files, preview them and remove individual attachments.
- Work on this Mac in the native app. Optionally let other devices in over Tailscale: they use a browser or an installable PWA (one window per server), connected with a QR or one-time code.

## Install and use

Maricode 1.4.11 requires an Apple Silicon Mac running macOS 14 or newer. **The app is ad-hoc signed. Neither the app nor the DMG has Apple notarization.** macOS may require approval again after an update. Check the source and file digest before following [Apple’s guidance](https://support.apple.com/102445). Stop if macOS reports malware or damage.

**Upgrading from 1.4.10 or earlier** requires a full app replacement because the subscription checks are part of the Mac app. Choose **Maricode → 업데이트 확인…** or download the DMG above. Save drafts and finish active work. If using the in-app download, choose **앱 종료 후 설치**. Open **처음 실행 안내.html** on the disk image, drag Maricode into Applications and open the installed copy. The Help menu’s **개인정보 보호 및 보안 안내…** explains launch warnings, folder access and voice permissions.

**For future compatible updates**, enable **업데이트 확인… → 다음 실행 때 자동 적용** on each Mac. The app checks stable releases at launch and every six hours, verifies the signed workspace and server package, then applies it on the next launch after a clean shutdown. You can also choose **지금 적용** when the workspace is idle. Remote web clients load the updated interface from the server. Native app, runtime and permission changes still require a DMG.

The built-in DMG downloader checks the size and SHA-256 digest supplied by GitHub. The 1.4.11 DMG SHA-256 is `cdc962b0fc9468330b8665fbfa5082160e43c59b8de6769f13bee52c5e6082f3`. For independent verification, the [release](https://github.com/wi202im/MARICODE/releases/tag/v1.4.11) includes an Ed25519 signature for `SHA256SUMS`. See `SOURCE-LINKS.txt` for verification instructions. The SHA-256 fingerprint of the public key file `Maricode-release-public.pem` is `e04714c35cb470268e6bab77e9c2982a5029f1cb3af429962eab5ecd176e614e`.

The Claude Code, Codex and Antigravity CLIs use their existing official installations and logins. Tailscale is optional for same-LAN access and required for the Tailscale connection path.

- [Installation, first session and remote access](apps/mac-launcher/USER-GUIDE.txt)
- [Build from source](apps/mac-launcher/BUILDING.txt)
- [Architecture and packaging](apps/mac-launcher/README.md)
- [Third-party notices and source delivery](apps/mac-launcher/NOTICES.txt)

No public relay or internet-facing server is provided. Do not put access tokens in URLs, issues or chat messages. Updating the app preserves its external data directory; unsent text and attachment drafts are only held in the current window.

Version 1.0.0 does not have the in-app update check; download this version from the link above. See the release notes for changes and exact verification limits.

## Develop

Node.js 26.7+ is required; the tested version is 26.12.1. There are no npm dependencies for MARICODE's own source or tests.

```sh
npm test
```

Building the native app also requires Xcode Command Line Tools and the pinned HAPI artifacts described in the build guide. Tests use synthetic data and temporary folders; live AI account tests are not run by this command.

- [Product requirements](docs/goals.md)
- [Current state and next work](docs/handoff.md)
- [Contributor workflow](AGENTS.md)

## Verification and limitations

- Voice commands use subscription quota. The Mac transcribes Korean on device. A remote browser may send audio to its speech service. The regular microphone only enters a draft. Remote servers check for signed conversation module updates on GitHub.
- Version 1.4.6 improved connection recovery and long conversations.
- Version 1.4.5 covers long-running uploads and manual retries. Version 1.4.4 adds automated and simulated mobile browser checks for multi-file attachments. Version 1.4.3 adds automated, synthetic UI and live isolated Antigravity ACP checks for mid-turn steer and stop-and-send. Version 1.4.2 adds automated and synthetic UI checks for these changes, plus real Antigravity settings changes and real-data recovery on the release Mac. Version 1.4.1 adds an automated check and an isolated start of the included HAPI 0.37.2 with an empty Hub identity file. Version 1.4.0 was tested with a signed bundle in an isolated app profile. Gemini session creation, replies and subscription quotas were exercised with the official Antigravity CLI. UI checks used headless Chrome at desktop and mobile widths; see the release notes for verification limits.
- CLI-only commands open the same HAPI session in an official terminal UI. The previous MCP/plugin/account/diagnostic command cards have been removed. Actual terminal handoff and return still need live verification.
- No Intel Mac build or App Store release. The app downloads a verified DMG; replacing the installed app is manual and preserves the external data directory.
- Each AI uses one connected official CLI settings location. Changing that connection is blocked while its sessions are active or unconfirmed.
- The Mac app shows a QR (Tailscale install link with the one-time code); no cross-machine automatic session synchronization, MCP OAuth/stdio editing or built-in terminal. Connection codes still require an accessible LAN/Tailscale server.
- Import does not copy credentials, MCP/settings, memory or attachment files. Originals and copies diverge after import. Codex subfolder discovery has automated coverage; resuming those specific subfolder conversations remains unverified.
- AI settings and approval choices depend on provider/HAPI support. Fast/plan option values were verified at the server; their actual response differences were not. Claude does not support the exposed per-message branching flow.
- A failed resume can recover after the Runner and Hub confirm it did not start; ambiguous requests are never automatically resent. Forced backend termination with unresolved state, or a settings change before engine readiness, may still require manual recovery.
- Clean second-Mac installation, company records, long sleep/wake, full sub-agent lifecycle and all new controls/shortcuts in native WKWebView remain unverified. Source and headless-engine checks are not a claim that those workflows have passed.

## License

MARICODE product code is [AGPL-3.0-only](LICENSE). Third-party notices and licenses retain their own terms. This source tree contains only the selected product and tests, without prior private history, account profiles, sessions or machine configuration.
