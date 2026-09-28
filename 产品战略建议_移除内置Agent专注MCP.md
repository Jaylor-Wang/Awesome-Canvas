# 产品战略：移除内置 Agent，专注 MCP

**内置 Agent 是负担，MCP 协议才是核心竞争力。**

目标外部 Agent **仅此两个**：OMP、Claude Code CLI。不维护 Cursor、Claude Desktop、Cline、Windsurf。

画布数据仍在浏览器本地，不虚构云同步。

---

## 为什么去掉内置 Agent

- 画布小窗对话比不上独立 CLI / IDE
- 维护对话 UI、权限面板、Skill、Codex 运行时成本高，且不是产品核心
- 用户会困惑「这是画布还是 Agent？」

**核心该保住**：无限画布、多模态生成、参考图/重绘、资产管理、MCP 原子工具。

```
浏览器打开画布（WebSocket 网关）
        │
OMP / Claude Code CLI  ──stdio --core──►  canvas-mcp
        │
工具改画布，顶栏 Undo 可撤销
```

---

## 现状（2026-09-28，v0.22.0 代码面）

Phase 1–3 主路径已落地。版本号未升，CHANGELOG 记在 `Unreleased`。

| 项 | 状态 |
|----|------|
| 内置 Agent 面板 / `use-agent-store` / `canvas-mcp/src/agent/` / `@openai/codex` | 已删 |
| 顶栏 `McpStatusIndicator`，WS 写入 `connected` / `clientCount` | 已接 |
| `use-mcp-bridge.ts` + Undo 前置快照 + `postState` 回刷 | 已接 |
| `--core` 仍 10 工具；未新增 tool 名 | 保持 |
| `ToolDispatcher` 超时 120000 ms | 未改 |
| `canvas_get_state({revision})` 无变化返回 `{unchanged:true}` | 已做 |
| 错误码 `[NO_CANVAS]` / `[TIMEOUT]` / `[INVALID_INPUT]` / `[APPLY_FAILED]` | 已做 |
| `session.ts` conversation / thread / approval / TurnAttachment | 已删 |
| 接入文档 `docs/content/docs/overview/mcp-omp-claude-code(.zh-CN).mdx` | 已挂 meta |
| README / canvas-mcp README / `agent-instructions.md` 面向 OMP + Claude Code | 已改 |

入口：

```
node canvas-mcp/dist/index.js mcp --core
```

开发用绝对路径（npx 会跑旧包）：

```
node E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js mcp --core
```

用户可见路径：`E:\Github\Awesome-Canvas\canvas-mcp\dist\index.js`

双进程：终端 A `cd canvas-mcp && npm start` 起网关（`127.0.0.1:17371`）；终端 B / OMP / Claude 走 stdio `--core`；浏览器保持画布标签页。OMP 本机 `mcp.enableProjectConfig: false`，配置必须写用户级 MCP，不要只放仓库 mcp.json。

`--core` 十工具：`canvas_get_state` `canvas_apply_ops` `canvas_create_generation_flow` `canvas_run_generation` `generation_get_status` `canvas_list_projects` `site_navigate` `prompts_search` `assets_list` `assets_add`

全量 35 工具仅给脚本。批量写、改视口、快捷生成一律 `canvas_apply_ops`（op：`add_node` / `update_node` / `delete_node` / `connect_nodes` / `set_viewport` / `select_nodes` / `run_generation`）。禁止新增 `canvas_batch_create_nodes` / `canvas_update_viewport` / `canvas_quick_generate`。

---

## 已解决待办

1. **端到端链路验证**：已落地全链路自动化集成测试（`session.test.ts`）：覆盖 WebSocket 连接握手、`canvas_apply_ops` 派发与执行创建文本节点、保存 Undo 前置快照、回传 `tool_result` 与 `state_sync`、MCP 读取验证新节点、用户端触发 Undo 撤销并执行 `postState` 回刷空快照全流程。
2. **文件名残留**：`web/src/services/api/canvas-agent.ts` 已规范重命名为 `web/src/services/api/canvas-mcp.ts`，导出类名更新为 `McpApiError`（保留 `AgentApiError` 兼容别名），并更新了 `use-mcp-bridge.ts` 等文件中的 import 引用。

---

## 维护规则与发版说明

1. **历史 CHANGELOG**（v0.21 及更早）仍写 Codex / 内置面板，属版本历史客观记录，保持原样不改。
2. **发版约定**：三处版本号目前为 `0.22.0`。未来发布 `0.23.0` 时，统一同步根目录 `VERSION`、`web/package.json`、`canvas-mcp/package.json`，并将 `CHANGELOG.md` 的 `Unreleased` 条目归入该版本标题下。
约束（后续改动仍遵守）：不新增 MCP 工具名；不改 120s 超时除非用户确认；不提交、不推送、不打 tag；遵循根目录 `AGENTS.md`。

---

## 代码锚点

```
canvas-mcp/src/server/mcp.ts            stdio MCP tools + resources
canvas-mcp/src/canvas/schemas.ts        toolNames / coreToolNames
canvas-mcp/src/canvas/tools.ts          compactCanvasState
canvas-mcp/src/canvas/operations.ts     糖工具 → canvas_apply_ops
canvas-mcp/src/canvas/tool-dispatcher.ts  120s 超时
canvas-mcp/src/canvas/state-manager.ts  内存快照 + revision
canvas-mcp/src/canvas/session.ts        WS/SSE 连接与工具分派
canvas-mcp/agent-instructions.md
web/src/stores/use-mcp-store.ts
web/src/components/mcp/mcp-status-indicator.tsx
web/src/pages/canvas/hooks/use-mcp-bridge.ts
web/src/services/api/canvas-mcp.ts      connectCanvasBridge
docs/content/docs/overview/mcp-omp-claude-code(.zh-CN).mdx
```
