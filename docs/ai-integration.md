# KuroFufu AI 联动模式（测试版）

测试版目前仅验证了 Codex。其他 Agent 已有接入模板，实际联动尚未测试。后续会继续扩展 Codex 的状态识别和联动能力。

在桌面版右键菜单的「系统设置」开启「AI 联动模式」。选择工具后点「发给 AI 自动配置」，再把复制的内容粘贴到该工具的聊天里。AI 会在本机合并并验证配置。「AI 状态提示音」可以单独开启。桌宠状态和动作也会显示在 OBS 透明源里，OBS 不播放提示音。

手动开启或启动时恢复 AI 联动模式，需要先成功监听本机端口 `27422`。启动失败时，模式保持关闭，开关下方会显示错误。端口被占用时，可以释放端口后重新打开开关。

关闭联动后，Fufu 会在后台结束监听和会话读取。立即重新开启时会等上一次监听退出，其他设置可继续操作。启动时会在后台读取会话标题，原有 Hook 配置无需调整。

Fufu 会随阅读、编辑和命令执行切换动作，任务完成或出错时给出表情反馈。

Codex 的完成灯泡和提示音只响应 Fufu 已跟踪的用户会话。正常会话即使暂时没有标题或已关闭「显示 AI 会话列表」，仍能触发反馈。后台审查、子任务、归档会话、无法确认归属的临时任务，以及中断后迟到的结束通知不会触发灯泡。

从 v1.7.0 起，会话模式显示仅支持 Codex。运行中的置顶会话用蓝紫渐变和双向漂移的光点表示 Ultra，用紫色星尘表示 Persistent。展开列表用对应色系的文字扫光区分模式。置顶卡片和展开列表里的紫色 ∞ 表示 Persistent，同时开启 Fast 时，∞ 变为蓝紫渐变，亮线加速。其他推理强度下，蓝色闪电表示 Fast。Fast 下文字扫光速度为常速的 1.5 倍，置顶背景速度保持不变。长会话重启后会分批查找设置，Fast 标识可能稍晚出现。使用旧版 Codex、缺少记录或单轮临时调整速度时，该标识可能无法反映本轮速度。沿用现有 Hook，无需额外授权。

Codex 图标右上角的数字表示本机可查到的累计上下文压缩次数。手动和自动压缩共用同一个计数，现有 Hook 配置可继续使用。在 AI 联动设置中选择 Codex 后，可用「显示会话压缩次数」同时控制主卡片和展开列表的数字。该选项默认开启。

动作、提示音、会话置顶与清除规则见 [AI 联动模式的动画与提示音](机制与动画触发条件.md#ai-联动模式的动画与提示音) 和 [Codex 会话列表](机制与动画触发条件.md#codex-会话列表)。

在 Codex 把已完成会话手动标记为未读后，Fufu 会在列表中恢复它的绿勾。旧会话日志已压缩时，Fufu 会读取本机历史记录来确认该轮成功完成。归档的会话不会显示。

如果漏收了结束通知，Fufu 会用本机可查到的轮次记录和已读状态校正列表。切换账号或长时间没有新消息时，仍在运行的任务会保留。

会话标题只占一行。悬停在有省略号的标题上，完整标题会显示在置顶卡片下方。提示框跟随鼠标所在会话的模式，运行中的 Ultra 使用深蓝紫底，Persistent 使用深灰紫底。

## Codex 订阅额度（v1.6.0 起）

1. 在「系统设置 → AI 联动模式」选择 Codex，完成 Hook 配置并确认已收到事件。
2. 「显示剩余额度」位于「显示会话压缩次数」下方，默认勾选。首次使用或从 v1.5.0 升级后，Fufu 顶部会询问是否允许查询。选择「暂不」不会联网，也不会反复询问，之后仍可在设置里点「允许查询」。
3. Fufu 通过 HTTPS 向 `chatgpt.com/backend-api/wham/usage` 发送当前 Codex 登录的访问令牌和账号 ID，通常每分钟查询一次。授权保存在本机当前用户的 Fufu 设置里，重启 Fufu、重启电脑和切换订阅账号后仍适用。关闭「显示剩余额度」可撤销授权，再次开启需重新允许。若授权保存失败，Fufu 不会开始查询。若撤销保存失败，本次运行立即停用查询，重启后可能恢复，请在同一设置处点「重试保存」。
4. 「显示 AI 会话列表」只控制会话。没有会话或关闭列表时，额度条仍单独显示在 Fufu 头顶。有会话且列表开启时，额度条显示在会话标题下方。
5. 额度条按服务端返回的周期显示 5 小时或每周剩余额度，剩余 20% 或更少时标红。悬停可查看百分比和重置倒计时。倒计时最多显示两个单位，例如「4天 13小时」「2小时 5分钟」或「15分钟」。

仅支持本机 Codex 登录的 ChatGPT 订阅，第三方 API 余额单独计算。登录文件为 `CODEX_HOME/auth.json`，默认在用户目录的 `.codex` 下。需要该文件包含可用的 ChatGPT 登录信息。登录信息仅在系统钥匙串中、文件无法访问或令牌失效时，请在 Codex 中确认登录账号。Fufu 不会刷新或写回凭据，也不会发送聊天内容、API Key 或刷新令牌。约每 10 秒在本机检查登录文件和账号变化，检测到切换时先移除旧账号的显示，再等待新额度。

授权后若识别到 API Key 登录，设置显示「当前使用 API 模式，暂不支持额度查询。」Fufu 会隐藏额度条和相关反馈，保留会话列表与任务联动。此时仅在本机检查登录状态。切换到有可用凭据的 ChatGPT 账号后，只要授权仍有效，Fufu 就会在下一次检查时自动恢复查询。

网络中断、服务临时没有返回额度或触发限流时，Fufu 会自动重试。只要本机仍能确认同一账号，额度条就保留各周期上次查到的值，直到收到新数据或该周期重置。此时条形略暗，悬停显示「上次剩余」和上次成功查询的本地日期及时间。其他设备上的消耗要等查询恢复后才能反映出来。

切换登录、凭据失效或进入隐私模式时立即隐藏。若界面长时间无法与本地后台通信，到达本地确认期限后也会隐藏。缓存只保留在内存中，重启后需重新获取。当前需能通过 HTTPS 直连 chatgpt.com。服务接口可能变化。

桌面 2D Fufu 在任一周期剩余 ≤ 20% 时会显得疲惫，发夹显示红色呼吸灯。此时快速打字仍会正常拍键，Fufu 会保持疲惫表情和缓慢的双马尾摆动。密集乱按仍会惹恼 Fufu，但甩尾更轻、更慢。快速移动鼠标时 Fufu 仍会跟随光标，但不会触发鼠标眩晕。

重置时先隐藏旧值，等待服务返回新额度。缺失周期的警示最多保留到上次有效查询后两分钟，超时本身不触发恢复。若旧值在重置时仍有效，重置后两分钟内收到同一账号该周期更高的额度，进度条仍会从原百分比回填。低额度周期恢复到 20% 以上且没有其他低额度警示时，Fufu 会抬头微笑并快速摆动双马尾。首次读取或切换账号时直接显示当前状态。关闭「显示剩余额度」可同时关闭进度条和额度反馈，其他会话功能不受影响。额度数据和这组反馈不转发给 OBS。

## 接入方式

| 工具 | 配置位置 |
| --- | --- |
| Codex | `~/.codex/hooks.json`（使用自定义 `CODEX_HOME` 时在该目录下） |
| Claude Code | `~/.claude/settings.json` |
| Cursor | `~/.cursor/hooks.json` |
| Qwen Code | `~/.qwen/settings.json` |
| WorkBuddy | `~/.workbuddy/settings.json`（CodeBuddy 使用 `~/.codebuddy/settings.json`） |
| Antigravity | `~/.gemini/config/hooks.json`，或工作区的 `.agents/hooks.json` |
| DeepSeek Harness | 保存成 `kurofufu-hooks.json`，把 `@deepseek-ai/dsh-hooks-codex` 的 `configPath` 指向它 |
| 豆包工作版 | 让 AI 按本机 HTTP 说明配置，客户端需要支持运行本机命令 |

接入说明会让 AI 保留已有设置和 hook，跳过等价的 KuroFufu 条目。Codex 配置完成后，在「设置 → Hooks」审核并信任新增条目，CLI 中使用 `/hooks`。Claude Code、Cursor 和 Qwen Code 也可以在客户端的 hook 管理界面检查配置是否启用。

信任后在 Codex 发送一条普通消息。Fufu 收到第一条 Codex Hook 后，设置显示「已收到 Codex Hook」，会话列表开始显示。复制配置用于准备接入，自动配置里的 HTTP 测试只检查本机监听，过程中不会播放任务动画。Hook 接收记录保存在本机，重启后可以直接恢复会话。

Windows 上使用 PowerShell 时，KuroFufu Hook 用 `&` 调用带引号的安装路径。如果旧条目缺少 `&`，可重新复制配置，由 Codex 只替换这些 KuroFufu 条目，再审核并信任更新后的条目。已手动改好的等价条目可以继续使用。

Codex 提问卡片和审批事件暂不联动。其他客户端仍可上报等待状态来触发提示音。撤回原因见[开发日志](development-log.md#2026-12-02-撤回-codex-提问卡片联动)。

官方参考：[Codex](https://learn.chatgpt.com/docs/hooks) · [Claude Code](https://code.claude.com/docs/en/hooks) · [Cursor](https://cursor.com/docs/hooks) · [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) · [CodeBuddy](https://cloud.tencent.com/document/product/1831/137030) · [Antigravity](https://antigravity.google/docs/hooks) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/hooks/hooks-codex)

## 本机接口和自测

开启模式后，可以向 `http://127.0.0.1:27422/agent/event` 或 `/hook` 发送 JSON。每个会话使用同一个 `session`，结束时发送 `done` 或 `idle`。可用状态为 `reading`、`working`、`running`、`waiting`、`error`、`done` 和 `idle`，其中 `waiting` 适用于 Codex 以外的客户端。

```sh
curl -fsS http://127.0.0.1:27422/agent/event \
  -H 'Content-Type: application/json' \
  --data '{"source":"Codex","session":"demo","status":"running"}'
```

能从标准输入提供 hook JSON 的客户端可以调用 `KuroFufu --hook <provider> [event]`。同一前台写入阶段敲完一段内置示例后保留内容供审阅，下一次写入从其他示例中抽取。 短时间内连续播出多段动作后，Fufu 会在敲代码时开始冒冷汗，手按原节奏继续打字。冒汗持续到晕眩或触发链中断，期间仍能继续读、写和运行。模拟敲键与手动输入共用「悬浮按键气泡」开关。写代码到运行的联动使用 KuroFufu 在本次运行期间分配的会话编号。桌宠和 OBS 显示内置示例。读取工具及部分只读命令会按工具名和文件后缀选择代码、文件或图片板。Codex 的本机历史能用新出现的 `imageView` 记录补齐当前运行轮次的看图事件。动画端只接收类型，提示词、文件名、图片和工具输出都不传到动画。HTTP 接口仅监听本机回环地址，并拒绝浏览器发起的跨站请求。

状态联动参考了 [KuroCat v5.1.2](https://github.com/qianyiai/KuroCat/releases/tag/v5.1.2)。
