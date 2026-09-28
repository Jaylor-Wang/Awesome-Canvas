# Awesome-Canvas 深度分析：高质量优化空间

基于仓库现状（2026-09-28，v0.23.0 代码面）。P0 / P1 主路径已落地；P2 / P3 仍是后续优化。

---

## 已完成：P0 / P1

### P0-1 画布巨型组件拆分

抽出独立 hooks（`web/src/pages/canvas/hooks/`）：

| 文件                           | 职责                           |
| ------------------------------ | ------------------------------ |
| `use-canvas-state.ts`          | 节点 / 连线 / 视口 / 选中      |
| `use-canvas-history.ts`        | Undo/Redo 防抖提交             |
| `use-mcp-bridge.ts`            | MCP WS 桥接 + 外部写 Undo 快照 |
| `use-plugin-host.tsx`          | 插件宿主                       |
| `use-viewport-culling.ts`      | 视口裁剪                       |
| `use-stable-node-callbacks.ts` | 节点回调引用稳定化             |
| `use-canvas-performance.ts`    | 开发态 FPS / 裁剪率            |

`project.tsx` 已接 `useMcpBridge` / `usePluginHost`。视口裁剪在页面内联（`visibleNodes` / `visibleConnections`，padding 280）。

**收口（非阻塞）**：`useCanvasState` / `useCanvasHistory` / `useVisibleNodes` / `useStableNodeCallbacks` 尚未替换 `project.tsx` 内联状态。页面仍约 3390 行。接入后主文件才能真正降到协调器规模。

### P0-2 画布节点渲染

- `CanvasNode` 保持 `React.memo`
- 页面只渲染视口内节点与连线，平移 / 缩放不遍历全图
- 稳定回调 hook 已抽出，待接到节点 map

### P1-1 图片生成 API 分层

`web/src/services/api/generation/`：

```
base.ts            适配器接口与公共类型
openai-adapter.ts  OpenAI 兼容
gemini-adapter.ts  Gemini
factory.ts         按 apiFormat 选适配器
utils.ts           尺寸 / 质量 / 比例规范化
__tests__/utils.test.ts
```

`image.ts` 已改用 `generation/utils`。`tsconfig.json` 目前 `exclude` 了 `generation/**`。

**收口**：`image.ts` 仍约 866 行，`generationFactory` 尚未成为 `requestGeneration` 的唯一入口。

### P1-2 MCP Session 拆分

`canvas-mcp/src/canvas/session.ts` 从 ~619 行收到 ~251 行。Codex conversation / thread / approval / TurnAttachment 已删。

职责拆出：

```
session.ts            连接协调 + 工具分派
state-manager.ts      内存快照 + revision
tool-dispatcher.ts    120s 超时（未改）
operations.ts         糖工具 → canvas_apply_ops
tools.ts              compactCanvasState
websocket-bridge.ts   WS 模块（抽出，待替换 session 内联 Map）
sse-bridge.ts         SSE 模块（同上）
```

测试：`session.test.ts`、`operations.test.ts`（NO_CANVAS / revision 短路 / 焦点写入）。

### P1-3 前端测试起步

- Vitest：`web/vitest.config.ts`，脚本 `test` / `test:ui` / `test:coverage`
- 已有：`canvas-node-geometry.test.ts`、`generation/utils.test.ts`
- `web/tests/image-thumbnail.test.ts` 仍走 `bun:test`，可迁 Vitest

未覆盖：画布交互、生成主路径、MCP bridge。不追求 80% 覆盖率，优先补这三条。

---

## 仍待做：P2 / P3

### P2

1. **图片处理 Web Worker**
   `web/src/lib/canvas/canvas-image-data.ts` 的 crop / split / upscale 仍在主线程。大图会卡 UI。不要改超时 / 体积上限，除非用户确认。

2. **Bundle 分析与依赖**
   无 visualizer。`radix-ui` 是否死依赖、lucide 是否可按图标导入，用分析报告再删，禁止盲删。

3. **TypeScript 更严**
   `strict: true` 已开。`noUncheckedIndexedAccess` / `noImplicitOverride` / `exactOptionalPropertyTypes` 未开。打开会大面积报错，单独做，不要夹在功能 PR 里。先把 `generation/**` 重新 include 进 `tsc`。

### P3

4. **生产监控** — 无 Sentry / Web Vitals。本地优先产品，接入前要明确 DSN 与隐私边界。
5. **配置 Store 拆分** — `use-config-store.ts` 仍兼渠道 / 模型 / 代理 / WebDAV。P0 画布状态接完再拆，避免双写。
6. **Lint / format 门禁** — 有 Prettier 脚本，无 ESLint、无 pre-commit。
7. **MCP 调试面** — 工具入参目前打 winston 日志。`http://127.0.0.1:17371/debug` 面板未做；需要时再加，不要先上复杂 UI。

---

## 约束（后续仍遵守）

- 先读后改，最小 diff；不擅自改无关文件
- 不新增 MCP 工具名；`ToolDispatcher` 120000 ms 不动，除非用户确认
- 不虚构云同步；目标客户端仅 OMP + Claude Code CLI
- 不提交、不推送、不打 tag；不改 VERSION（升 0.25.0 时三处一起改）

---

## 建议下一刀

1. 把已抽出的 `useCanvasState` / `useCanvasHistory` / `useVisibleNodes` 接到 `project.tsx`（真正消化巨型组件）
2. `session.ts` 改用已有 `WebSocketBridge` / `SseBridge`，去掉重复 Map
3. `requestGeneration` 走 `generationFactory`；`image.ts` 只留编排
4. 补 `mcp-bridge` 与 `canvas-apply-ops` 前端单测

P2 Worker / bundle / 更严 TS 等主路径接线后再做。
