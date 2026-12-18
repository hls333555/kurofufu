# KuroFufu AI 联动模式（测试版）

测试版目前仅验证了 Codex。其他 Agent 已有接入模板，实际联动尚未测试。后续会继续扩展 Codex 的状态识别和联动能力。

在桌面版右键菜单的「系统设置」开启「AI 联动模式」。选择工具后点「发给 AI 自动配置」，再把复制的内容粘贴到该工具的聊天里。AI 会在本机合并并验证配置。「AI 状态提示音」可以单独开启。桌宠状态和动作也会显示在 OBS 透明源里，OBS 不播放提示音。

手动开启或启动时恢复 AI 联动模式，需要先成功监听本机端口 `27422`。启动失败时，模式保持关闭，开关下方会显示错误。端口被占用时，可以释放端口后重新打开开关。

Fufu 会随阅读、编辑和命令执行切换动作，任务完成或出错时给出表情反馈。

Codex 图标右上角的数字表示本机可查到的累计上下文压缩次数。手动和自动压缩共用同一个计数，现有 Hook 配置可继续使用。在 AI 联动设置中选择 Codex 后，可用「显示会话压缩次数」同时控制主卡片和展开列表的数字。该选项默认开启。

在「显示会话压缩次数」下方可关闭默认开启的「显示剩余额度」。目前仅选择 Codex 时可见。置顶卡片底部按本机记录显示账号的 5 小时或每周剩余额度，剩余 20% 或更少的额度条变红。读到额度回升时，对应进度条会平滑增长到新值。悬停可查看剩余百分比和重置倒计时。倒计时最多显示两个单位，例如「4天 13小时」「2小时 5分钟」或「15分钟」。额度约每 10 秒从本机记录刷新一次。切换账号后，可能需要先在新账号发送一条消息，等 Codex 写入新的用量记录再显示。

桌面 2D Fufu 在任一周期剩余 ≤ 20% 时会显得疲惫，发夹显示红色呼吸灯。当所有低额度周期都有高于 20% 的新记录时，Fufu 会抬头微笑并快速摆动双马尾。首次读取直接显示当前状态。隐藏会话列表后仍保留桌宠反馈，关闭「显示剩余额度」可同时关闭进度条和桌宠反馈。额度数据和这组反馈不转发给 OBS。

动作、提示音、会话置顶与清除规则见 [AI 联动模式的动画与提示音](机制与动画触发条件.md#ai-联动模式的动画与提示音) 和 [Codex 会话列表](机制与动画触发条件.md#codex-会话列表)。

会话标题只占一行。悬停在有省略号的标题上，完整标题会显示在置顶卡片下方。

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
