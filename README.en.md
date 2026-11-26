# 🎵 KuroFufu — Hatsune Miku Fufu Desktop Pet

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> &nbsp;|&nbsp;
  <strong>🇺🇸 English</strong> &nbsp;|&nbsp;
  <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="MIT software license" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="Desktop build targets for Windows, macOS, and Linux" />
</p>

KuroFufu is a transparent, always-on-top desktop pet featuring Hatsune Miku Fufu. Fufu follows the cursor, types, uses the mouse, and taps keys with her twin ponytails. The desktop app uses Tauri v2, Rust, and Canvas 2D.

[Download](https://github.com/hls333555/kurofufu/releases) · [Run the web playground locally](#playground)

## 🎬 Animation Demo

<p align="center">
  <a href="docs/fufu-demo.webp"><img src="docs/fufu-demo.webp" width="560" alt="Hatsune Miku Fufu idling, following the cursor, typing while holding the mouse, tapping with her ponytails, and covering her eyes in privacy mode" /></a>
</p>

<p align="center"><sub>Recorded with the v1.0.0 2D renderer. The loop shows single and simultaneous ponytail taps, mouse input, and password privacy.</sub></p>

## 📥 Downloads and Platforms

Find installers and release notes in [KuroFufu Releases](https://github.com/hls333555/kurofufu/releases). The Build from Source section also covers local builds.

| Platform | Artifacts from the current release workflow |
| --- | --- |
| Windows x64 | NSIS installer `KuroFufu-*-x64-setup.exe` |
| macOS Apple silicon (macOS 11 or later) | ARM64 `.dmg` and `.app.tar.gz`. |
| Linux x86_64 and ARM64 | `.deb` and, when its build succeeds, `.AppImage`. Global input prefers X11. The evdev fallback needs permission to read input devices. |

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
- **Twin ponytail key taps**. Each ponytail handles one half of the board. Smart, edge, custom, and off modes are available under Keyboard · OBS · System. Click keycaps to select custom targets. Ponytail taps produce drops and ripples. Where the hair passes over a hand or the mouse, the overlap fades briefly and returns to full opacity on contact.
- **Expression and idle movement**. Fufu follows the cursor or the latest keyboard or mouse action. She breathes, blinks, and sways her hair at rest. Sustained typing takes her from shy to happy. Rubbing her head makes her lift her hands, smile with closed eyes, and emit floating particles. Active frame-rate caps are 60 or 30 FPS, with a normal idle target of 30 FPS.
- **Keyboard orientation**. The default is a Fufu-facing compact 65% board. Viewer-facing orientation is also available. The renderer still reads existing 108-key settings, and the 108-key button is temporarily disabled.
- **Desktop controls**. Transparent regions pass clicks through. Click-through can be locked, with Alt or Option for a temporary override. The menu and tray offer always-on-top, launch at login, and 20%–150% scaling. Windows and macOS have display selection, and macOS has a transparent Fufu menu bar icon.
- **Password privacy**. When Windows or macOS detects a password field, key forwarding is suppressed, Fufu covers her eyes, and the keyboard is masked. The web playground has a privacy button and a test password field.
- **Transparent OBS source**. Enable the source in settings and copy its URL. The default is `http://127.0.0.1:27421/obs`. Add it as a Browser source in OBS to mirror keyboard, mouse, and privacy activity. OBS-only mode hides the desktop window.
- **Updates and languages**. The app checks this fork’s GitHub Releases. The Windows installer and macOS app support in-app updates. Linux opens the download in a browser. Desktop languages are Simplified Chinese, Traditional Chinese, English, Japanese, and Korean, with a system-language option.

The available appearance is **Hatsune Miku Fufu in 2D**. BigFish remains in the source as an animation reference. Skin switching and 3D are temporarily disabled.

## 🤖 MCP Integration

The MCP settings controls are hidden. Existing clients can still connect over Stdio or use local HTTP while the desktop app is running with MCP enabled. The server name is `kurofufu`. Local HTTP is enabled by default. For Stdio-only use, set `mcpEnabled` to `false` in `settings.json`.

### Option A · Stdio

This example assumes the app is installed in Applications on macOS. On Windows, use the path to your `KuroFufu.exe`.

```json
{
  "mcpServers": {
    "kurofufu": {
      "command": "/Applications/KuroFufu.app/Contents/MacOS/KuroFufu",
      "args": ["--mcp"]
    }
  }
}
```

### Option B · Local HTTP

```json
{
  "mcpServers": {
    "kurofufu": {
      "url": "http://127.0.0.1:27420/mcp"
    }
  }
}
```

| Tool | Current use |
| --- | --- |
| `get_settings` / `update_settings` | Read or save scale, bubbles, always-on-top, click-through, keyboard orientation, `twinTailKeyMode`, and `twinTailKeyIds`. |
| `list_fufus` / `get_fufu_schema` | Inspect built-in and custom appearance records and the existing customization schema. |
| `upsert_fufu` / `delete_fufu` | Save or delete custom appearance records. The current desktop app displays Fufu in 2D. |

Settings are stored under `%APPDATA%\kuro-fufu-pet` on Windows, `~/Library/Application Support/kuro-fufu-pet` on macOS, and `~/.config/kuro-fufu-pet` on Linux. Existing `tailKeyMode` and `tailKeyIds` fields are accepted and saved with the new twin-ponytail names.

## 🛠️ Build from Source

Install the Tauri build prerequisites for your platform, Rust stable, and Node.js. The release workflow uses Node.js 22.

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

<a name="playground"></a>

### Local web playground

Use this command to run the web playground locally.

```bash
npm run dev -- --config vite.web.config.ts
```

Open the `/kurofufu/` address printed in the terminal. Run `npm run build:web` for a static site in `dist-web/`. The Android directory currently builds WebView assets with `npm run build:android-web`. The native APK entry points are still pending.

<details>
  <summary>View the playground</summary>

  <p align="center"><img src="docs/fufu-playground.webp" width="580" alt="The KuroFufu 1.0.0 web playground running locally" /></p>

</details>

### macOS release signing

The workflow builds an ARM64 app and verifies the signature inside the DMG and `.app.tar.gz`. Maintainers can use the [macOS signing script](scripts/macos-codesign.sh) to generate a certificate outside the repository, then store the Base64 P12 and its password in `MACOS_SIGNING_CERT_P12_BASE64` and `MACOS_SIGNING_CERT_PASSWORD`. The workflow uses ad hoc signing when the secrets are absent. Apple notarization is a separate step.

```bash
scripts/macos-codesign.sh create-cert /path/outside/repo/kurofufu-signing
gh secret set MACOS_SIGNING_CERT_P12_BASE64 < /path/outside/repo/kurofufu-signing/kurofufu-signing.p12.base64
gh secret set MACOS_SIGNING_CERT_PASSWORD < /path/outside/repo/kurofufu-signing/kurofufu-signing.password
```

## 📈 Releases and Project Progress

The current source version is **1.0.0**. Follow [Releases](https://github.com/hls333555/kurofufu/releases) and the [commit history](https://github.com/hls333555/kurofufu/commits/main/) for project updates.

## ☕ Feedback and Support

Contributions are welcome through [Pull Requests](https://github.com/hls333555/kurofufu/pulls). For a bug fix, include the affected operating system, reproduction steps, and screenshots. You can also star the project on [GitHub](https://github.com/hls333555/kurofufu).

## 📄 License and Credits

Upstream project · [KuroCat](https://github.com/qianyiai/kurocat)

The software code is released under the [MIT License](LICENSE). Desktop bundles include the original MIT text and the third-party notices.

Hatsune Miku Fufu is an unofficial fan adaptation. See the [third-party notices](THIRD-PARTY-NOTICES.md) for Hatsune Miku and BigFish credits, asset sources, and licensing terms.
