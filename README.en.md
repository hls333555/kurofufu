# 🎵 KuroFufu — Hatsune Miku Fufu Desktop Pet

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> &nbsp;|&nbsp;
  <strong>🇺🇸 English</strong> &nbsp;|&nbsp;
  <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases/latest"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="MIT software license" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="Desktop build targets for Windows, macOS, and Linux" />
</p>

KuroFufu is a transparent, always-on-top desktop pet featuring Hatsune Miku Fufu. Fufu follows the cursor, types, uses the mouse, and taps keys with her twin ponytails. The desktop app uses Tauri v2, Rust, and Canvas 2D.

KuroFufu is an independently maintained fork of KuroCat. [Original KuroCat repository](https://github.com/qianyiai/KuroCat)

[Download](https://github.com/hls333555/kurofufu/releases/latest) · [Run the web playground locally](#playground)

## What's New in v1.8.3

If a Codex usage check fails or is rate-limited, Fufu keeps the last known values on screen. Hover over the dimmed bars to see when they were last updated. This release also fixes missed refill animations, false session completion alerts, and flickering during updates on macOS.

## AI Integration

**Session modes (Codex only).** Turn on **Show AI Session List** in AI Integration Mode to see Ultra and Persistent on the top card and in the expanded list. Running Persistent sessions show an ∞ icon that turns blue and purple when Fast is also on. Other sessions use a blue lightning bolt for Fast. Existing Codex hooks work without changes.

**AI Integration Mode (beta).** Enable it in desktop settings, use **Set up with AI** to connect Codex, then trust the hooks in Codex. Fufu shows running, completed, and failed sessions. Click a session to open it in Codex. Fufu reacts to task progress, with OBS animation mirroring and optional status sounds. Codex is the only client tested for this release.

**Codex subscription usage.** After connecting Codex, select **Allow requests** above Fufu or under **System Settings → AI Integration Mode → Show remaining usage**. The bars show the five-hour or weekly limits available on your plan. Hover for reset countdowns. The bars stay visible when the session list is empty or hidden. Fufu reacts when usage runs low or recovers.

**Permission and privacy.** With permission, Fufu sends your local Codex access token and account ID to `chatgpt.com` over HTTPS, typically once a minute. Permission persists across restarts and account changes. Turn off **Show remaining usage** to revoke it. If saving fails, select **Retry saving** before restarting Fufu. During an outage, Fufu keeps the last known values in memory while it can verify the same local account. Each value stays visible until checks resume or its period resets. Checks pause in API key mode and resume when you sign back in with ChatGPT if access is still allowed.

[AI Integration setup](docs/ai-integration.md) · [v1.8.3 release notes](.github/release-notes/v1.8.3.md)

<p align="center">
  <a href="docs/fufu-ai-integration-v1.8.webp"><img src="docs/fufu-ai-integration-v1.8.webp" width="420" alt="Sample Codex sessions show Fufu reading, typing, running a command, and reacting to completion" /></a>
</p>

<p align="center"><sub>AI Integration demo recorded with sample sessions.</sub></p>

## 🎬 Animation Demo

<p align="center">
  <a href="docs/fufu-demo-single-ponytail.webp"><img src="docs/fufu-demo-single-ponytail.webp" width="560" alt="Hatsune Miku Fufu idling, following the cursor, typing while holding the mouse, tapping a key with one ponytail, covering her eyes in privacy mode, and smiling when petted" /></a>
</p>

<p align="center"><sub>2D animation demo in v1.8.1. The ponytail on the left taps N once.</sub></p>

## 📥 Downloads and Platforms

Find installers and release notes in [KuroFufu v1.8.3](https://github.com/hls333555/kurofufu/releases/tag/v1.8.3). The Build from Source section also covers local builds.

| Platform | Artifacts from the current release workflow |
| --- | --- |
| Windows x64 | [Windows installer](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-1.8.3-x64-setup.exe) |
| macOS Apple silicon (macOS 11 or later) | [Apple Silicon DMG](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.dmg) · [Application archive](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.app.tar.gz) |
| Linux x86_64 and ARM64 | [x86_64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-amd64.deb) · [ARM64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-arm64.deb); available AppImages are listed on the release page. Global input uses X11 first and depends on device access when falling back to evdev. |

On macOS, grant Accessibility and Input Monitoring in System Settings → Privacy & Security for global keyboard and mouse reactions. macOS may ask for those permissions again after replacing an ad hoc signed build. [Desktop release workflow](.github/workflows/release.yml)

## ✨ Core Features

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/fufu-keyboard.webp" alt="The compact 65% keyboard facing Fufu and facing the viewer" />
      <br/><sub>Both orientations of the compact 65% keyboard</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/fufu-mouse.webp" alt="Fufu holding the mouse with independent left and right button highlights" />
      <br/><sub>Separate feedback for left and right mouse clicks</sub>
    </td>
  </tr>
</table>

- **Keyboard and mouse**. Fufu reaches for each key and highlights it on contact. She can type while holding the mouse. Left, right, and middle buttons and the scroll wheel have separate feedback. The floating key labels can be turned off.
- **Twin ponytail key taps**. Each ponytail handles one half of the board. Smart, edge, custom, and off modes are available under System Settings. Click keycaps to select custom targets. Ponytail taps produce drops and ripples. Where the hair passes over a hand or the mouse, the overlap fades briefly and returns to full opacity on contact.
- **Expression and idle movement**. Fufu follows the cursor or the latest keyboard or mouse action. She breathes, blinks, and sways her hair at rest. Sustained typing takes her from shy to happy. Repeatedly moving the cursor back and forth over her head makes her lift her hands, smile with closed eyes, and emit floating particles. On desktop, tracking the cursor back and forth rapidly for a while gives Fufu a dizzy expression. Active frame-rate caps are 60 or 30 FPS. Awake 2D idle targets 20 FPS.
- **Starry eyes and sleep reactions**. Fufu lights a bulb and shows starry eyes when a connected AI session completes. Fufu dozes off after about 28 seconds of inactivity (18 seconds in the web playground). Deep sleep in 2D targets 15 FPS. Waking her by typing, clicking, or scrolling, or typing a rapid burst while she is awake, makes her puff her cheeks and flick her twin tails.
- **Keyboard orientation**. The default is a Fufu-facing compact 65% board. Viewer-facing orientation is also available. The renderer still reads existing 108-key settings, and the 108-key button is temporarily disabled.
- **Desktop controls**. Transparent regions pass clicks through. Click-through can be locked, with Alt or Option for a temporary override. The menu and tray offer always-on-top, launch at login, and 20%–150% scaling. Windows and macOS have display selection, and macOS has a transparent Fufu menu bar icon.
- **Double-click to launch an app**. On Windows, macOS, and Linux, choose an app in settings and double-click Fufu’s head to open it. Its icon floats up and fades while it launches. Windows accepts `.exe` and `.lnk` files, and Linux lists installed desktop apps.
- **Password privacy**. When Windows or macOS detects a password field, key forwarding is suppressed, Fufu covers her eyes, and the keyboard is masked. The web playground has a privacy button and a test password field.
- **Transparent OBS source**. Enable the source in settings and copy its URL. The default is `http://127.0.0.1:27421/obs`. Add it as a Browser source in OBS to mirror keyboard, mouse, and privacy activity. OBS-only mode hides the desktop window.
- **Updates and languages**. The app checks this fork’s GitHub Releases. When an in-app download is available, click the update button or the hanging connector. Fufu pulls the cable and shows progress on the hair clips. The Windows installer and macOS app support in-app updates. On Linux, you can download the matching package in the app and install it manually. Desktop languages are Simplified Chinese, Traditional Chinese, English, Japanese, and Korean, with a system-language option.

The available appearance is **Hatsune Miku Fufu in 2D**. BigFish remains in the source as an animation reference. Skin switching and 3D are temporarily disabled.

## 🛠️ Build from Source

Install the Tauri build prerequisites for your platform, Rust stable, and Node.js. The release workflow uses Node.js 22.

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

Local builds automatically prune idle caches. Run `npm run cache:status` to check usage. See [local build cache management (Chinese)](docs/local-build-cache.md).

Settings are stored under `%APPDATA%\kuro-fufu-pet` on Windows, `~/Library/Application Support/kuro-fufu-pet` on macOS, and `~/.config/kuro-fufu-pet` on Linux. Existing `tailKeyMode` and `tailKeyIds` fields are accepted and saved with the new twin-ponytail names.

<a name="playground"></a>

### Local web playground

Use this command to run the web playground locally.

```bash
npm run dev -- --config vite.web.config.ts
```

Open the `/kurofufu/` address printed in the terminal. Run `npm run build:web` for a static site in `dist-web/`. The Android directory currently builds WebView assets with `npm run build:android-web`. The native APK entry points are still pending.

<details>
  <summary>View the playground</summary>

  <p align="center"><img src="docs/fufu-playground-v1.8.webp" width="580" alt="The KuroFufu 1.8.1 web playground running locally" /></p>

</details>

### Publishing a desktop release

Sign in to GitHub CLI on the Mac that holds the signing certificate. Commit and push the version change and `.github/release-notes/vX.Y.Z.md`, then run the release script from that commit with the actual version.

```bash
scripts/release.sh vX.Y.Z
```

The terminal shows build jobs and their current steps, followed by local signing and publishing progress. Add `--background` for an unattended release and a printed log path. Keep the signing Mac logged in and online. To resume after a GitHub build ID has been assigned, append the `--run-id` argument shown in the output.

GitHub builds all three platforms and adds the Windows and Linux packages to a release draft. The script downloads the macOS `.app` and signs it with the existing certificate in the `.kurofufu-signing` directory next to the repository. It verifies the DMG and `.app.tar.gz`, uploads them, and publishes only after checking the required assets and checksums. Set `KUROFUFU_SIGNING_DIR` for a different certificate location. [Local signing script](scripts/macos-codesign.sh) · [Release workflow](.github/workflows/release.yml)

## 📈 Releases and Project Progress

The current source version is **1.8.3**. Follow [Releases](https://github.com/hls333555/kurofufu/releases) and the [commit history](https://github.com/hls333555/kurofufu/commits/main/) for project updates.

## ☕ Feedback and Support

Contributions are welcome through [Pull Requests](https://github.com/hls333555/kurofufu/pulls). For a bug fix, include the affected operating system, reproduction steps, and screenshots. You can also star the project on [GitHub](https://github.com/hls333555/kurofufu).

## 📄 License and Credits

Thanks to KuroCat creator qianyiai and all KuroCat contributors for laying the groundwork for the desktop pet animations, keyboard and mouse interactions, and cross-platform support. [Creator’s GitHub profile](https://github.com/qianyiai)

The software code is released under the [MIT License](LICENSE). Desktop bundles include the original MIT text and the third-party notices.

Hatsune Miku Fufu is an unofficial fan adaptation. See the [third-party notices](THIRD-PARTY-NOTICES.md) for Hatsune Miku and BigFish credits, asset sources, and licensing terms.
