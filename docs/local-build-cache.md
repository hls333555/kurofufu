# 本地构建缓存

本地开发用 npm 入口即可。清理跟随任务执行，没有系统定时任务或应用内后台服务。退出 Fufu 不触发清理，长时间没有开发任务时也不会唤醒电脑。

## 常用入口

| 命令 | 处理范围 |
| --- | --- |
| `npm run tauri:build`、`npm run tauri -- build` | 保留原有构建参数和产物路径，管理 Release 编译缓存。加 `--debug` 改用 Debug 缓存。 |
| `npm run tauri:dev`、`npm run tauri -- dev` | 使用 Debug 编译缓存。开发服务运行时暂停共享缓存清理。 |
| `npm run build` | 前端构建成功后检查缓存。由 Tauri 调用时让外层任务负责清理。 |
| `npm run test:rust` | 执行锁定依赖的桌面 Rust 测试。可追加 `-- --target aarch64-apple-darwin` 等参数。 |
| `npm run test:frontend` | 执行 Playwright 测试，支持原来的过滤条件、报告和输出路径。 |
| `npm run test:local -- COMMAND [ARGS...]` | 本地模拟和性能测试。进程结束后移除本次临时目录，即使测试失败也保留原退出码。需要留存的日志和结果请写到临时目录外。 |
| `npm run preview:render -- OUTPUT COMMAND [ARGS...]` | 运行导出脚本并验证成品，成功后清理本次预览的临时目录。`npm run preview` 仍是 Vite 静态预览服务。 |

## 导出动画和测试数据

用 `KUROFUFU_TMP` 存放中间帧、测试数据库和模拟记录。测试和导出脚本也可以使用系统临时目录接口。运行器给每个任务设置独立的 `TMPDIR`、`TMP` 和 `TEMP`。导出脚本将成品写到 `KUROFUFU_PREVIEW_OUTPUT`，它是 `OUTPUT` 对应的绝对路径。命令参数直接传递。需要管道或变量展开时传入脚本文件。

以下示例用 FFmpeg 生成三帧测试图并导出 GIF。在仓库根目录运行，先确认示例输出路径可用。

```sh
npm run preview:render -- ../kurofufu-preview/cache-demo.gif sh -ec '
  ffmpeg -loglevel error -f lavfi -i testsrc=size=64x64:rate=3 -frames:v 3 "$KUROFUFU_TMP/%03d.png"
  ffmpeg -loglevel error -i "$KUROFUFU_TMP/%03d.png" "$KUROFUFU_PREVIEW_OUTPUT"
'
```

导出命令退出码为零，且成品为新建或有变化的非空普通文件时，才会立即清理中间帧。文件检查不验证媒体能否播放。失败时保留临时目录供排查。自定义脚本应等待全部子任务完成后再退出。

## 回收规则

- 只管理仓库内 `.kurofufu-cache/` 下由工具创建并标记的目录。默认在任务前后检查。遇到并发任务时跳过共享回收，每个任务独立处理自己的临时文件。
- Rust Debug 和 Release 合计 5 GiB 为软预算。超过时优先移除最久未使用、闲置满 24 小时的整组缓存，回到预算内就停止。连续使用仍超额时，创建已满 7 天的缓存也可重建。近期的构建可以短暂超过预算。
- Swift 模块缓存和遗留临时目录闲置满 7 天后回收。可用空间低于 30 GiB 时优先移除其他空闲编译缓存，保留本次任务要用的类型，仍遵守 Rust 超额与过期规则。
- 状态检查用 `npm run cache:status`。要清空全部受管缓存，包括近期编译缓存和失败的预览临时目录，先用 `npm run cache:clean -- --dry-run` 确认范围，再用 `npm run cache:clean`。下次编译会更慢。遇到安装包、签名材料或备份标记时跳过整组。请将所有需保留的文件放在缓存区外。
- 使用 Cargo 的 [build.build-dir](https://doc.rust-lang.org/cargo/reference/config.html#buildbuild-dir) 分离中间文件，保留原 `CARGO_TARGET_DIR` 和安装包路径。推荐 Rust stable 和 Node.js 22。手动指定 `CARGO_BUILD_BUILD_DIR`、直接执行 Cargo 或使用不支持该配置的旧工具链时，外部中间文件不会由此工具清理。
- 常规 CI 构建、测试继续沿用工作流已有缓存。工具不扫描整个系统临时目录、历史工作区、用户全局依赖、签名目录或已安装应用。

运行 `npm run test:cache` 可在隔离目录验证回收策略。实现见 [任务入口](../scripts/local-work.mjs) 和 [回收规则](../scripts/local-cache.mjs)。
