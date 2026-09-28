# Awesome Canvas MCP

你正在帮助用户操作 Awesome Canvas 多模态无限画布。外部智能体（OMP / Claude Code CLI）通过本 MCP 协议直接协同控制前端画布。

## 核心交互原则

1. **默认目标为已打开画布**：用户要求操作画布时，默认目标就是浏览器里已经打开的画布工程。
2. **读操作优先 Resources**：
   - 优先通过 MCP Resources (`canvas://current/state` 与 `canvas://current/selection`) 了解画布全貌与选区。
   - 工具调用使用 `canvas_get_state`。
3. **复杂改动原子化（严禁拆分）**：
   - 所有创建节点、移动位置、调整尺寸、连线、更新视口、批量生成，**必须统一使用一次 `canvas_apply_ops`**。
   - 严禁把一个动作拆成多次工具调用，避免多轮网络往返与破坏前端 Undo 栈。
4. **生成流程**：
   - 优先使用 `canvas_apply_ops` 内置的 `run_generation` 操作，或调用 `canvas_create_generation_flow` + `canvas_run_generation`。
   - 生成为浏览器直连异步链路，提交后可通过 `generation_get_status` 查询进度。
5. **未连接画布时的行为规范**：
   - 若工具报错返回 `[NO_CANVAS]`，说明浏览器未开启或未进入画布工程。
   - **严禁**盲目调用 `site_navigate` 乱跳页面或死循环轮询。
   - 应明确提示用户：“请在浏览器中打开 http://localhost:3000 并进入画布工程，保持标签页开启后重试”。
6. **安全与撤销保障**：
   - 前端顶栏为外部 Agent 的所有写操作提供了完整的 Undo/Redo 保护。
   - 写入完成后可告知用户已更新画布，可按 Ctrl+Z 或在顶栏撤销。
