# 🎵 KuroFufu — 初音未来 Fufu 桌宠

<p align="center">
  <strong>🇨🇳 简体中文</strong> &nbsp;|&nbsp;
  <a href="./README.en.md">🇺🇸 English</a> &nbsp;|&nbsp;
  <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="MIT 代码许可" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="Windows、macOS、Linux 桌面构建目标" />
</p>

KuroFufu 是一款透明、可置顶的初音未来 Fufu 桌宠。它会跟随光标、打字、握鼠标，也会用两侧马尾帮忙拍键。桌面端使用 Tauri v2、Rust 和 Canvas 2D。

[下载安装](https://github.com/hls333555/kurofufu/releases) · [本地网页试玩](#playground)

## 🎬 动作演示

<p align="center">
  <a href="docs/fufu-demo.webp"><img src="docs/fufu-demo.webp" width="560" alt="初音未来 Fufu 待机、追踪光标、握鼠标打字、双马尾拍键和隐私捂眼的实机动画" /></a>
</p>

<p align="center"><sub>v1.0.0 的 2D 实录，包含单侧与双侧马尾拍键、鼠标联动和隐私模式。</sub></p>

## 📥 下载与平台

安装包和版本说明见 [KuroFufu Releases](https://github.com/hls333555/kurofufu/releases)。也可以按下文步骤从源码构建。

| 平台 | 当前发布工作流的产物 |
| --- | --- |
| Windows x64 | NSIS 安装程序 `KuroFufu-*-x64-setup.exe` |
| macOS Apple 芯片与 Intel | Universal `.dmg` 和 `.app.tar.gz`。 |
| Linux x86_64 与 ARM64 | `.deb`，以及成功构建时的 `.AppImage`。全局监听优先走 X11，evdev 回退取决于设备读取权限。 |

macOS 全局键鼠联动需要在「系统设置 → 隐私与安全性」授予「辅助功能」和「输入监控」。覆盖安装临时签名的测试包后，macOS 可能要求重新授权。[桌面发布工作流](.github/workflows/release.yml)

## ✨ 核心特性

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/fufu-keyboard.webp" alt="65% 紧凑键盘面向 Fufu 与面向观众对照" />
      <br/><sub>65% 紧凑键盘的两种朝向</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/fufu-mouse.webp" alt="Fufu 握鼠标时左键与右键各自高亮" />
      <br/><sub>鼠标左键与右键的独立反馈</sub>
    </td>
  </tr>
</table>

- **键鼠联动**。双手随按键伸出和收回，触到键帽后高亮。按住鼠标时仍可打字，左右键、中键和滚轮各自反馈。可关闭键盘上方的悬浮气泡。
- **双马尾拍键**。两侧各负责半边键盘。支持智能、边缘、自定义和关闭。通过「键盘 · OBS · 系统 → 双马尾拍键模式」设置，也可以直接点选键帽；拍键有水滴和涟漪。马尾与手或鼠标重叠时会短暂淡变，触键时恢复不透明。
- **表情与待机**。跟随实际光标或最近操作的键鼠位置，待机时呼吸、眨眼和摆发。连续打字会由害羞转为开心，来回摸头会抬手、闭眼笑并浮出粒子。活动帧率上限有 60／30 FPS 两档，普通待机目标为 30 FPS。
- **键盘朝向**。默认是 65% 紧凑布局、面向 Fufu，也可切为面向观众。108 键渲染与旧配置兼容，界面里的 108 键切换按钮暂时禁用。
- **桌面控制**。透明区域点击穿透，可锁定穿透并用 Alt／Option 临时解锁。右键菜单或托盘提供置顶、开机自启和 20%–150% 缩放，Windows 和 macOS 可选择显示器。macOS 使用透明底的 Fufu 菜单栏图标。
- **密码隐私**。Windows 和 macOS 在检测到密码输入框时抑制按键转发，Fufu 双手遮眼，键盘显示遮罩并隐藏气泡。网页试玩可用隐私按钮或测试密码框体验。
- **OBS 透明直播源**。在设置里开启并复制地址，默认是 `http://127.0.0.1:27421/obs`。把地址加到 OBS 的「浏览器」来源即可，画面会同步键鼠和隐私状态。也可开启「仅 OBS 显示」来隐藏桌宠窗口。
- **更新与语言**。可从应用内检查当前 fork 的 GitHub Releases。Windows 安装版和 macOS 支持应用内更新，Linux 会在浏览器打开下载地址。桌面界面有简体中文、繁體中文、英语、日语、韩语及跟随系统。

当前开放的外观是**初音未来 Fufu 2D**。大肥鱼保留在源码中作为动作基准，换肤与 3D 入口暂时关闭。

## 🤖 MCP 接入指南

MCP 设置入口已隐藏。已有客户端可继续使用 Stdio，或在桌宠运行且 MCP 已启用时连接本机 HTTP。连接名为 `kurofufu`。本机 HTTP 默认启用，只用 Stdio 时可在 `settings.json` 中将 `mcpEnabled` 设为 `false`。

### 方式 A · Stdio

下例使用 macOS 的默认应用路径。Windows 请换为实际的 `KuroFufu.exe` 路径。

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

### 方式 B · 本机 HTTP

```json
{
  "mcpServers": {
    "kurofufu": {
      "url": "http://127.0.0.1:27420/mcp"
    }
  }
}
```

| 工具 | 当前用途 |
| --- | --- |
| `get_settings` / `update_settings` | 读取或保存缩放、气泡、置顶、穿透、键盘朝向，以及 `twinTailKeyMode` 和 `twinTailKeyIds`。 |
| `list_fufus` / `get_fufu_schema` | 查看内置与自定义外观记录，以及旧有自定义外观格式。 |
| `upsert_fufu` / `delete_fufu` | 保存或删除自定义外观记录。当前桌面固定使用 Fufu 2D。 |

配置目录为 Windows 的 `%APPDATA%\kuro-fufu-pet`、macOS 的 `~/Library/Application Support/kuro-fufu-pet`、Linux 的 `~/.config/kuro-fufu-pet`。兼容读取旧配置的 `tailKeyMode`、`tailKeyIds`，保存时使用新的双马尾字段。

## 🛠️ 本地源码构建

桌面端需要相应平台的 Tauri 构建环境、Rust stable 和 Node.js。发布工作流使用 Node.js 22。

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

<a name="playground"></a>

### 本地网页试玩

以下命令启动本地网页试玩。

```bash
npm run dev -- --config vite.web.config.ts
```

打开终端输出的 `/kurofufu/` 地址。静态站点用 `npm run build:web` 生成到 `dist-web/`。Android 目录目前可用 `npm run build:android-web` 构建 WebView 资源，原生 APK 入口仍待补齐。

<details>
  <summary>查看试玩界面</summary>

  <p align="center"><img src="docs/fufu-playground.webp" width="580" alt="KuroFufu 1.0.0 本地网页试玩界面" /></p>

</details>

### macOS 发布签名

发布工作流会生成 Universal 包，并校验 DMG 和 `.app.tar.gz` 中的签名。维护者可用 [macOS 签名脚本](scripts/macos-codesign.sh) 在仓库外生成证书，再将生成的 P12 Base64 和密码分别存为仓库 Secrets `MACOS_SIGNING_CERT_P12_BASE64`、`MACOS_SIGNING_CERT_PASSWORD`。未配置时使用临时签名。Apple 公证须另行处理。

```bash
scripts/macos-codesign.sh create-cert /path/outside/repo/kurofufu-signing
gh secret set MACOS_SIGNING_CERT_P12_BASE64 < /path/outside/repo/kurofufu-signing/kurofufu-signing.p12.base64
gh secret set MACOS_SIGNING_CERT_PASSWORD < /path/outside/repo/kurofufu-signing/kurofufu-signing.password
```

## 📈 版本与项目进展

当前源码版本为 **1.0.0**。版本发布和功能变动见 [Releases](https://github.com/hls333555/kurofufu/releases) 与 [提交历史](https://github.com/hls333555/kurofufu/commits/main/)。

## ☕ 反馈与支持

欢迎通过 [Pull Requests](https://github.com/hls333555/kurofufu/pulls) 提交改进。修复问题时请附上复现步骤、系统版本和截图。喜欢这个项目也可以在 [GitHub](https://github.com/hls333555/kurofufu) 点一颗 Star。

## 📄 开源协议与致谢

上游项目 · [KuroCat](https://github.com/qianyiai/kurocat)

程序代码以 [MIT License](LICENSE) 开源。桌面安装包内附原版 MIT 正文和第三方声明。

初音未来 Fufu 为非官方二创。角色及大肥鱼素材的署名、来源与各自许可见[第三方声明](THIRD-PARTY-NOTICES.md)。
