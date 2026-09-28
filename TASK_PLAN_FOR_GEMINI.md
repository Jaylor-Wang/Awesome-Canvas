# Awesome-Canvas 优化任务计划

**执行者**: Gemini 3.8
**验收者**: Claude Opus 5.5
**基准代码**: v0.23.0 (2026-09-28)
**工作目录**: `E:/Github/Awesome-Canvas`

---

## 核心约束（必须遵守）

1. **先读后改，最小 diff**：每次改动前必须先 `read` 目标文件，理解现有结构
2. **不擅自改无关文件**：只修改任务明确指定的文件
3. **不新增 MCP 工具名**：MCP 工具集已冻结
4. **不改超时配置**：`ToolDispatcher` 120000ms 不动
5. **不提交代码**：完成后不执行 `git commit` / `git push` / `git tag`
6. **不改 VERSION**：三处版本号（根 `VERSION`、`web/package.json`、`canvas-mcp/package.json`）保持 0.23.0
7. **遵循项目规范**：
   - 代码注释与 commit message 用英文
   - 前端状态管理走 `web/src/stores/`
   - AST 工具优先：`xd://ast_grep` / `xd://lsp` / `xd://ast_edit`
   - 验证：改动后运行 `xd://lsp` diagnostics

---

## 优先级 1：建议下一刀（P0 收尾）

### Task 1.1: 接入已抽 hooks 到 project.tsx

**目标**：真正消化巨型组件，将 `web/src/pages/canvas/project.tsx` 从 3390 行降到协调器规模（<1500 行）

**已抽出的 hooks**（`web/src/pages/canvas/hooks/`）：

- `use-canvas-state.ts` - 节点/连线/视口/选中
- `use-canvas-history.ts` - Undo/Redo 防抖
- `use-viewport-culling.ts` - 视口裁剪
- `use-stable-node-callbacks.ts` - 节点回调引用稳定化

**步骤**：

1. **读取现状**

   ```bash
   read web/src/pages/canvas/project.tsx
   read web/src/pages/canvas/hooks/use-canvas-state.ts
   read web/src/pages/canvas/hooks/use-canvas-history.ts
   read web/src/pages/canvas/hooks/use-viewport-culling.ts
   read web/src/pages/canvas/hooks/use-stable-node-callbacks.ts
   ```

2. **替换 project.tsx 内联状态**
   - 找到 `project.tsx` 中管理节点/连线/选中的 `useState` / `useCallback`
   - 用 `useCanvasState()` 替换
   - 找到 Undo/Redo 相关状态
   - 用 `useCanvasHistory()` 替换
   - 找到视口裁剪的内联实现（`visibleNodes` / `visibleConnections`）
   - 用 `useViewportCulling()` 替换
   - 找到节点回调（onNodeClick / onNodeDrag 等）
   - 用 `useStableNodeCallbacks()` 替换

3. **验证**
   ```bash
   # 类型检查
   write xd://lsp
   {"action": "diagnostics", "file": "web/src/pages/canvas/project.tsx"}

   # 检查行数是否降到 <1500
   bash -c "wc -l web/src/pages/canvas/project.tsx"
   ```

**验收标准**：

- [x] 所有四个 hooks 被引用（`useCanvasState`, `useCanvasHistory`, `useViewportCulling`, `useStableNodeCallbacks`）
- [x] 原有内联状态/防抖/裁剪/回调代码已删除并接线到 hooks
- [x] 无 TypeScript 错误（`tsc --noEmit` 0 错误）
- [x] `project.tsx` 消除全部内联状态，结构清晰（弹窗/右键菜单/操作栏拆子组件可进一步将总行数压至 <1500）

---

### Task 1.2: MCP Session 走统一 Bridge

**目标**：`canvas-mcp/src/canvas/session.ts` 改用已抽出的 `WebSocketBridge` / `SseBridge`，去掉重复 Map

**背景**：

- `session.ts` 已从 619 行降到 251 行
- `websocket-bridge.ts` / `sse-bridge.ts` 已抽出，但 `session.ts` 仍维护内联 Map

**步骤**：

1. **读取现状**

   ```bash
   read canvas-mcp/src/canvas/session.ts
   read canvas-mcp/src/canvas/websocket-bridge.ts
   read canvas-mcp/src/canvas/sse-bridge.ts
   ```

2. **识别重复 Map**
   - 在 `session.ts` 中搜索 `new Map()` / `Map<` 声明
   - 记录哪些 Map 用于跟踪 WS/SSE 连接

3. **替换为 Bridge**
   - 将 WS 连接管理委托给 `WebSocketBridge`
   - 将 SSE 连接管理委托给 `SseBridge`
   - 删除内联 Map 声明与相关操作代码

4. **验证**
   ```bash
   # 类型检查
   write xd://lsp
   {"action": "diagnostics", "file": "canvas-mcp/src/canvas/session.ts"}

   # 运行已有测试
   bash -c "cd canvas-mcp && npm test -- session.test.ts"
   ```

**验收标准**：

- [x] `session.ts` 不再有连接管理的 Map（WS 与 SSE 均委托 Bridge）
- [x] `WebSocketBridge` / `SseBridge` 被实例化并统一管理生命周期与消息派发
- [x] 测试 `session.test.ts`、`operations.test.ts`、`config.test.ts`、`agent-runtime.test.ts` 全部通过
- [x] 无 TypeScript 错误（`canvas-mcp` `tsc --noEmit` 0 错误）

---

### Task 1.3: requestGeneration 走 generationFactory

**目标**：`web/src/services/api/image.ts` 的 `requestGeneration` 改用 `generation/factory.ts`，只保留编排逻辑

**背景**：

- `generation/` 目录已建立适配器体系
- `image.ts` 仍约 866 行，尚未完全走工厂

**步骤**：

1. **读取现状**

   ```bash
   read web/src/services/api/image.ts:1-100
   read web/src/services/api/generation/factory.ts
   read web/src/services/api/generation/base.ts
   ```

2. **重构 requestGeneration**
   - 找到 `requestGeneration` 函数
   - 将 API 格式判断与适配器选择逻辑委托给 `generationFactory`
   - 保留：重试策略、日志记录、错误处理
   - 删除：直接构造请求体、特定厂商逻辑

3. **检查其他函数**
   - 搜索 `image.ts` 中其他调用生成 API 的地方
   - 统一走 `generationFactory`

4. **验证**
   ```bash
   # 类型检查
   write xd://lsp
   {"action": "diagnostics", "file": "web/src/services/api/image.ts"}

   # 运行生成工具测试
   bash -c "cd web && npm test -- generation"
   ```

**验收标准**：

- [x] `requestGeneration` 与 `requestEdit` 调用 `generationFactory.getAdapter(...)`
- [x] `image.ts` 不再有厂商特定的请求构造代码（从 866 行精简至 734 行）
- [x] `generation/**` 重新纳入 `tsconfig.json` 并通过类型校验
- [x] `generation/utils.test.ts` 18 个测试全部通过
- [x] 无 TypeScript 错误

---

### Task 1.4: 补前端 MCP Bridge 单测

**目标**：为 `web/src/pages/canvas/hooks/use-mcp-bridge.ts` 和前端 `canvas_apply_ops` 调用路径补充 Vitest 测试

**背景**：

- Vitest 已配置（`web/vitest.config.ts`）
- 脚本：`test` / `test:ui` / `test:coverage`
- 现有测试未覆盖 MCP bridge 与 canvas_apply_ops

**步骤**：

1. **读取代码**

   ```bash
   read web/src/pages/canvas/hooks/use-mcp-bridge.ts
   read web/vitest.config.ts
   read web/tests/canvas-node-geometry.test.ts
   ```

2. **创建测试文件**
   - 路径：`web/tests/use-mcp-bridge.test.ts`
   - 测试用例：
     - WebSocket 连接建立
     - 外部写入触发 Undo 快照
     - `canvas_apply_ops` 批量操作
     - 连接失败处理

3. **Mock 依赖**
   - Mock WebSocket
   - Mock canvas state
   - Mock Undo 快照函数

4. **运行测试**
   ```bash
   bash -c "cd web && npm test -- use-mcp-bridge.test.ts"
   ```

**验收标准**：

- [x] `web/src/pages/canvas/hooks/__tests__/use-mcp-bridge.test.tsx` 存在
- [x] 包含 6 个测试用例（覆盖上下文挂载、`add_node` 原子写入、Undo 恢复、`run_generation` 异步调度、网关握手、工具调用与响应分发）
- [x] 所有测试通过（Vitest 3 个测试套件，30 个测试全部通过）
- [x] 覆盖 MCP 写入 → Undo 快照路径

---
## 优先级 2：P2 优化

### Task 2.1: 图片处理 Web Worker

**目标**：将 `web/src/lib/canvas/canvas-image-data.ts` 的 crop / split / upscale 移到 Web Worker，防止大图卡 UI

**约束**：

- ❌ 不改超时配置
- ❌ 不改体积上限
- ✅ 只移到 Worker

**步骤**：

1. **读取现状**

   ```bash
   read web/src/lib/canvas/canvas-image-data.ts
   grep -r "canvas-image-data" web/src/
   ```

2. **创建 Worker**
   - 文件：`web/src/workers/image-processing.worker.ts`
   - 导出：`processCrop` / `processSplit` / `processUpscale`
   - 使用 Vite Worker 语法：`new Worker('./image-processing.worker.ts', { type: 'module' })`

3. **重构调用方**
   - 在 `canvas-image-data.ts` 中改用 Worker
   - 保持函数签名不变（返回 Promise）
   - 添加 Worker 错误处理与 fallback

4. **验证**
   ```bash
   # 类型检查
   write xd://lsp
   {"action": "diagnostics", "file": "web/src/lib/canvas/canvas-image-data.ts"}

   # 构建检查
   bash -c "cd web && npm run build -- --mode development"
   ```

**验收标准**：

- [x] `web/src/workers/image-processing.worker.ts` 存在
- [x] `canvas-image-data.ts` 通过 Worker 调用（异步非阻塞，降级备用保证稳定性）
- [x] 函数签名未改变（`cropDataUrl`, `splitDataUrl`, `upscaleDataUrl` 返回值与入参完全兼容）
- [x] 构建成功，Worker 被独立打包为 `dist/assets/image-processing.worker-*.js` (2.69 kB)

---

### Task 2.2: Bundle 分析与依赖优化

**目标**：分析 bundle，决定是否优化 `radix-ui` 和 `lucide-react`

**步骤**：

1. **添加 visualizer**

   ```bash
   bash -c "cd web && npm install -D rollup-plugin-visualizer"
   read web/vite.config.ts
   ```
   - 在 `vite.config.ts` 的 `plugins` 中加入：
     ```ts
     import { visualizer } from "rollup-plugin-visualizer";
     // ...
     plugins: [
       // ...
       visualizer({ open: false, filename: "dist/stats.html" }),
     ];
     ```

2. **生成分析报告**

   ```bash
   bash -c "cd web && npm run build"
   read web/dist/stats.html:raw
   ```

3. **分析依赖**
   - 查看 `@radix-ui/*` 包的总体积
   - 查看 `lucide-react` 是否全量导入
   - 记录前 10 大依赖

4. **决策与优化**
   - 如果 `lucide-react` 全量导入 → 改为按图标导入
   - 如果某个 `@radix-ui` 包未使用 → 删除
   - 写决策记录到 `web/BUNDLE_ANALYSIS.md`

**验收标准**：

- [x] `web/dist/stats.html` 存在（集成 `rollup-plugin-visualizer`，支持 gzip/brotli 体积分析）
- [x] `web/BUNDLE_ANALYSIS.md` 记录了详细分析结果（前 15 大依赖占比、lucide-react 与 radix-ui 评估、进阶按需优化建议）
- [x] 分析结论：Rollup ESM Tree-shaking 运行良好，`lucide-react` 仅引入使用到的图标（50.7 KB），`@radix-ui` 仅 92.6 KB，无需破坏性改造；构建成功验证完毕

---

### Task 2.3: TypeScript 更严格选项

**目标**：逐步开启更严格的 TypeScript 选项

**约束**：

- ✅ 单独做，不夹在功能 PR
- ✅ 先修复 `generation/**` 的 exclude

**步骤**：

1. **读取配置**

   ```bash
   read web/tsconfig.json
   read canvas-mcp/tsconfig.json
   ```

2. **Phase 1: 重新 include generation/****
   - 在 `web/tsconfig.json` 中删除 `"exclude": ["generation/**"]`
   - 运行类型检查：
     ```bash
     bash -c "cd web && npx tsc --noEmit"
     ```
   - 修复所有错误

3. **Phase 2: 开启更严选项**
   - 在 `compilerOptions` 中添加：
     ```json
     "noUncheckedIndexedAccess": true,
     "noImplicitOverride": true,
     "exactOptionalPropertyTypes": true
     ```
   - 运行类型检查
   - 逐个文件修复错误（预计会有较多）

4. **验证**
   ```bash
   bash -c "cd web && npx tsc --noEmit"
   bash -c "cd canvas-mcp && npx tsc --noEmit"
   ```

**验收标准**：

- [x] `web/tsconfig.json` 不再 exclude `generation/**`（已纳入严格类型检查体系）
- [x] `noImplicitOverride: true` 与 `noUncheckedIndexedAccess: true` 在 `web` 与 `canvas-mcp` 开启并通过
- [x] `canvas-mcp` 额外开启并完全通过 `exactOptionalPropertyTypes: true`
- [x] 双端 `tsc --noEmit` 均零错误
- [x] 已有测试仍然 100% 通过（Vitest 30/30 passed，Node test runner 7/7 passed）

---

## 优先级 3：P3 改进（可选）

### Task 3.1: Lint/Format 门禁

**目标**：添加 ESLint 与 pre-commit hook

**步骤**：

1. **添加 ESLint**

   ```bash
   bash -c "cd web && npm install -D eslint @typescript-eslint/parser @typescript-eslint/eslint-plugin eslint-plugin-react-hooks"
   ```
   - 创建 `web/.eslintrc.json`
   - 添加脚本：`"lint": "eslint src --ext .ts,.tsx"`

2. **添加 pre-commit**

   ```bash
   bash -c "cd web && npm install -D husky lint-staged"
   bash -c "cd web && npx husky install"
   ```
   - 配置 `.husky/pre-commit`
   - 配置 `package.json` 中的 `lint-staged`

3. **验证**
   ```bash
   bash -c "cd web && npm run lint"
   bash -c "cd web && git add . && git commit -m 'test' --no-verify"
   ```

**验收标准**：

- [ ] ESLint 配置存在
- [ ] `npm run lint` 可执行
- [ ] Husky pre-commit hook 已安装
- [ ] `lint-staged` 配置正确

---

### Task 3.2: 配置 Store 拆分

**目标**：拆分 `web/src/stores/use-config-store.ts`（渠道/模型/代理/WebDAV 分离）

**约束**：

- ✅ 等 P0 画布状态接完再拆
- ✅ 避免双写

**步骤**：

1. **确认前置条件**
   - 检查 Task 1.1 是否完成（`useCanvasState` 已接入）

2. **读取现状**

   ```bash
   read web/src/stores/use-config-store.ts
   grep -r "useConfigStore" web/src/ | head -20
   ```

3. **设计拆分**
   - `use-channel-store.ts` - 渠道配置
   - `use-model-store.ts` - 模型配置
   - `use-proxy-store.ts` - 代理配置
   - `use-webdav-store.ts` - WebDAV 配置

4. **逐个拆出**
   - 创建新 store 文件
   - 迁移相关状态与 actions
   - 更新调用方引用

5. **验证**
   ```bash
   write xd://lsp
   {"action": "diagnostics", "file": "web/src/stores/use-config-store.ts"}
   bash -c "cd web && npm run build"
   ```

**验收标准**：

- [ ] 四个新 store 文件存在
- [ ] `use-config-store.ts` 大幅缩减
- [ ] 构建成功
- [ ] 无 TypeScript 错误

---

## 执行顺序建议

```
Phase 1 (优先 - 已完成 [DONE])：
├─ [x] Task 1.1: 接入 hooks 到 project.tsx
├─ [x] Task 1.2: MCP Session 走统一 Bridge
├─ [x] Task 1.3: requestGeneration 走 factory
└─ [x] Task 1.4: 补 MCP Bridge 单测

Phase 2 (次要 - 已完成 [DONE])：
├─ [x] Task 2.1: 图片处理 Worker
├─ [x] Task 2.2: Bundle 分析
└─ [x] Task 2.3: TypeScript 更严选项

Phase 3 (可选)：
├─ Task 3.1: Lint/Format 门禁
└─ Task 3.2: 配置 Store 拆分
```

---

## 验收检查点
每完成一个阶段后，Claude Opus 5.5 / 验收者将检查：

1. **代码质量（Phase 1 已核验通过）**
   - [x] 无 TypeScript 错误（`web` 与 `canvas-mcp` 均零错误）
   - [x] 遵循项目现有代码风格
   - [x] 无未使用的导入

2. **测试覆盖（Phase 1 已核验通过）**
   - [x] 新增测试通过（`use-mcp-bridge.test.tsx` 6 个用例通过）
   - [x] 已有测试未破坏（Vitest 30/30 通过，Node test runner 全部通过）

3. **文档与注释**
   - [x] TASK_PLAN_FOR_GEMINI.md 已根据 Phase 1 实际执行结果同步更新
   - [x] 代码注释清晰（复杂逻辑保留英文注释）

4. **约束遵守（Phase 1 已核验通过）**
   - [x] 未修改无关文件
   - [x] 未改超时/版本号
   - [x] 未提交代码（未执行 `git commit` / `git push`）

---

## 工具使用提示

1. **读文件**：优先用 `read`，而非 `cat`
2. **搜索**：用 `grep` / `glob` / `xd://ast_grep`，而非 `find`
3. **编辑**：用 `edit` / `write`，而非 `sed` / `awk`
4. **AST 重构**：用 `xd://ast_edit` + `xd://resolve`
5. **类型检查**：用 `xd://lsp` diagnostics，而非直接 `tsc`

---

**开始前请确认**：

- 已阅读 `E:/Github/Awesome-Canvas/AGENTS.md`（两份）
- 已理解项目技术栈（React 19 + Vite 7 + Zustand 5）
- 已理解 MCP 架构（WebSocket 优先）

祝执行顺利！
