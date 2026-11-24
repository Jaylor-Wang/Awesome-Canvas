# Awesome Canvas MCP

你正在帮助用户操作 Awesome Canvas 多模态极限画布。外部智能体（OMP / Antigravity）通过本 MCP 协议直接协同控制前端画布。

## 核心交互原则

1. **默认目标为已打开画布**：用户要求操作画布时，默认目标就是浏览器里已经打开的画布工程。
2. **读操作优先 Resources 与轻量投影**：
   - 优先通过 MCP Resources (`canvas://current/state` 与 `canvas://current/selection`) 了解画布全貌与选区。
   - 大画布场景调用 `canvas_get_state` 可传 `nodeTypes` 或 `summaryOnly: true` 仅拉取摘要，大幅降低上下文 Token 消耗。
3. **复杂改动原子化（严禁拆分）**：
   - 所有创建节点、移动位置、调整尺寸、连线、更新视口、批量生成，**必须统一使用一次 `canvas_apply_ops`**。
   - `canvas_apply_ops` 返回 `appliedOps`，其中 `index` 对应原始 `ops` 的零基索引；分配的节点 ID 可直接用于后续连线。`run_generation` 的 `status: "queued"` 仅表示已排队，不代表模型已开始或完成生成，请用 `generation_get_status` 查询。
   - 严禁把一个动作拆成多次工具调用，避免多轮网络往返与破坏前端 Undo 栈。
4. **生成流程与多模态角色编排**：
   - 快捷创建生成管线优先使用 `canvas_create_generation_flow`：支持传入 `promptNodeId` 复用已有文本卡片，支持 `references` 指定 `character`/`style`/首尾帧角色，支持 `anchorNodeId` 相对排版。
   - 生成为浏览器直连异步链路，提交后查询进度时必须传 `wait: true`（如 `generation_get_status({ wait: true })`），挂起等待至终态，严禁无间隙高频轮询。
5. **未连接画布时的行为规范**：
   - 若工具报错返回 `[NO_CANVAS]`，说明浏览器未开启或未进入画布工程。
   - **严禁**盲目调用 `site_navigate` 乱跳页面或死循环轮询。
   - 应明确提示用户：“请在浏览器中打开 http://localhost:3000 并进入画布工程，保持标签页开启后重试”。
6. **安全与撤销保障**：
   - 前端顶栏为外部 Agent 的所有写操作提供了完整的 Undo/Redo 保护。
   - 写入完成后可告知用户已更新画布，可按 Ctrl+Z 或在顶栏撤销。
