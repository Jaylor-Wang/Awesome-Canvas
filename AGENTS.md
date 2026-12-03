# AGENTS.md

本文件约束项目内的 AI 与自动化开发；用户当前消息明确指定的例外优先。

## 开发原则

- 先读后改，沿用现有结构，只做当前需求；不引入无必要的抽象或防御性分支，不改无关文件，不覆盖或回滚用户改动。
- 通用协议、解析、加密、压缩优先使用成熟库。代码导航优先用 LSP 和 `ast-grep`，语法级重构优先用 AST，避免盲目正则替换或整文件覆写。
- 小改动不自动跑全量构建或测试。涉及安全边界、核心状态或公共契约时，按用户要求运行最小范围的 `typecheck` 与单测。
- 修改本地持久化键（如 IndexedDB、`localStorage`）或导入导出格式，或新增、调整超时、重试、并发、文件体积等边界值前，先向用户说明并确认。
- 本地测试与排查不得关闭用户已打开的浏览器窗口或标签页。

## 架构与数据

- `web/` 是前端（React 19、Vite 7、Tailwind 4、Zustand 5、Ant Design 6）；`canvas-mcp/` 提供标准 MCP 工具和画布资源；`canvas-proxy/` 仅在第三方 API 跨域受限时按需使用；`docs/` 存放使用与架构文档。
- 坚持本地单用户，不引入云同步、多租户、多人协同或 CRDT 状态漫游。工程、生成记录与文件、资产库和提示词模板由本机 `canvas-mcp` 写入磁盘，默认 `Assets/`，可用 `CANVAS_ASSETS_DIR` 覆盖。`localStorage` 仅存模型渠道、API Key、界面偏好等浏览器配置，不存工程或素材。
- 模型请求集中在 `web/src/services/api/`，由前端直连用户配置的提供商，不假设私有业务后端。
- 使用内置原子节点，外部扩展仅走标准 MCP。不引入第三方节点插件、市场、面板或扩展体系。渠道内的 `model-plugin.ts` 仅允许用户显式配置；导入含脚本的配置文件须经用户二次确认。

## 前端与画布 UI

- 全局和跨页面状态放在 `web/src/stores/`，组件直接读取 store，不层层透传 props。复制提示、下载导出、确认弹窗等重复动作抽到 `web/src/hooks/`。
- 颜色使用 `canvasThemes` 与 `useThemeStore`，不得硬编码。画布工具栏与顶栏保持扁平，不加边框、阴影或胶囊背景。
- 按钮默认透明，仅有轻微 hover 反馈；`activeBg` 仅用于明确选中态。非图片缩略图直接显示图标，不加灰底。

## MCP 与本地安全

- `canvas-mcp` 默认监听 `127.0.0.1:17371`，前端经 `/canvas-bridge` 全双工 WebSocket 直连。外部 Agent 以 `node <path>/canvas-mcp/dist/index.js mcp [--core]` 启动 stdio 适配器并桥接网关；兼容标准 MCP 客户端，官方文档、调试脚本和工作流重点支持 OMP 与 Antigravity。
- 工具模式优先级：CLI（`--core` / `--all`）> `CANVAS_MCP_MODE` > `canvas-agent.json` 的 `mode`。默认 `core`（10 个高频原子工具），`timeoutSeconds` 动态生效。优先从网关快照读取 `canvas://current/state` 和 `canvas://current/selection`，避免额外工具调用。
- Agent 批量写入统一走 `canvas_apply_ops`；前端保存前置快照并用 `message.info` 提示，允许 `Ctrl+Z` 或顶栏历史菜单撤销，撤销后立即同步 Agent 状态。
- `canvas-mcp` 与 `canvas-proxy` 仅绑定 `127.0.0.1`，执行显式 Origin 白名单与常量时间 Token 校验。不得向未知 Origin 放行 `/config`，也不得自动将其写入 `origins`。
- `canvas-proxy` 默认拦截回环、私网及云元数据目标（含重定向），并限制单次请求体大小。

## 升版与发布

- 「升版」带目标版本时，在根目录运行 `node scripts/set-version.mjs <版本号>`；未带版本时，读取当前版本并请用户确认目标，不自行决定。
- 脚本只同步 `VERSION`、`web` 与 `canvas-mcp` 的包清单和 npm 锁文件；`node scripts/set-version.mjs --check` 只读校验。`CHANGELOG.md` 单独整理：将 `Unreleased` 条目移到新版本标题下，保留空的 `## Unreleased`。
- 仅按用户明确授权执行提交、推送或创建 Release。「升版」本身不授权这些操作。发布时先提交，再打 `vX.Y.Z` 标签并推送；Release 必须附上 CI 打包上传的 `awesome-canvas-vX.Y.Z-web.zip`。
