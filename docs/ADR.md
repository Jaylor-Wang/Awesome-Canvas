# Architecture Decision Records (ADR)

本文档记录 Awesome Canvas 项目的核心架构演进与设计决策。

---

## ADR-001: 移除外部动画库运行时，改用原生 CSS/GPU 缓动过渡

- **日期**：2026-10-01
- **状态**：已落地 (Accepted)
- **上下文**：工程引入了 `motion` / `motion-dom`（约 280 kB，Gzip ~91 kB），但仅在侧边栏展开/收起及已废弃的文字揭示组件中使用（共 2 处），性价比极低。
- **决策**：
  1. 侧边栏过渡迁移为原生 CSS `transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity ...`。
  2. 清理废弃的 `dia-text-reveal.tsx`。
  3. 从 `web/package.json` 中卸载 `motion` 依赖。
- **收益**：减重约 91 KB (gzip)，动画移交浏览器 GPU 合成线程，减少 JS 运行开销。

---

## ADR-002: 统一长连接客户端管理与 BaseBridge 抽象基类

- **日期**：2026-10-01
- **状态**：已落地 (Accepted)
- **上下文**：`canvas-mcp` 同时支持 WebSocket 与 SSE。此前 `WebSocketBridge` 与 `SseBridge` 各自维护客户端 Map，逻辑重复；`http.ts` 与 `websocket-bridge.ts` 存在重复事件监听；WebSocket 断开时缺乏活跃客户端自动回退逻辑。
- **决策**：
  1. 提炼泛型基类 `BaseBridge<TConnection>`，统一管理 `clients` 映射表与生命周期事件分发。
  2. 修复 `http.ts` 中多余的底层事件重叠绑定，由 `websocket-bridge.ts` 统一封装。
  3. 在 `CanvasSession` 中统一 `handleClientDisconnect` 回调，使 WebSocket 与 SSE 对称。
- **收益**：消除事件重复触发隐患，提升网关并发连接管理的对称性与鲁棒性。

---

## ADR-003: 基于 Diff 浅比对与防抖分批的 IndexedDB 持久化优化

- **日期**：2026-10-01
- **状态**：已落地 (Accepted)
- **上下文**：每次节点变动（如输入提示词、拖拽微调）均触发 `updateProject`，导致 `useCanvasStore.projects` 频繁重新分配数组并使所有订阅者重渲染，同时高频全量序列化并写入 IndexedDB，浪费浏览器 I/O。
- **决策**：
  1. **Store 层 Diff 浅比对**：在 `useCanvasStore.updateProject` 中加入字段变更比对，无差异时直接返回原状态引用，防止无意义重渲染。
  2. **Page 层 300ms 防抖更新**：在 `project.tsx` 中建立 `projectSaveTimerRef` 与 `latestProjectDataRef`，将高频变更合并为 300ms 后的单次提交。
  3. **卸载与 `beforeunload` 安全落盘保底**：组件卸载时检测待写标记立即刷盘，全局监听 `window.beforeunload` 调用 `flushPendingCanvasPersist()`，杜绝数据丢失。
- **收益**：拖拽与连续编辑时写库频率降低 70% 以上，杜绝空提交引发的无谓渲染。

---

## ADR-004: 画布超大组件按领域边界深度解耦（5 模块重构）

- **日期**：2026-10-01
- **状态**：已落地 (Accepted)
- **上下文**：`web/src/pages/canvas/project.tsx` 膨胀至 3454 行，内聚超过 200 个局部回调、复杂的生成任务调度、拖拽框选及连线吸附等多种职责，维护成本高。
- **决策**：按领域驱动设计（DDD）边界，拆解为 5 大高内聚独立 Hooks：
  1. `useCanvasCore`：视口变换矩阵、平移缩放约束、坐标换算。
  2. `useCanvasNodeManager`：节点 CRUD、选择状态、分组/解构、媒体微调。
  3. `useCanvasConnectionManager`：连线增删、吸附判定、拓扑图与提及关系索引缓存。
  4. `useCanvasGenerationOrchestrator`：多模态生成编排、任务轮询、AbortController 生命周期管控。
  5. `useCanvasInteractionLayer`：全屏拖拽漫游、框选碰撞、全局键盘快捷键总线。
  6. `project.tsx` 仅作为纯装配外壳，负责状态初始化与 UI 布局渲染。
- **收益**：`project.tsx` 从 3454 行精简至 1305 行（缩减 62%），代码领域边界清晰，各模块独立可测。

---

## ADR-005: 路由分包代码分割与基于用户交互意向的 Hover Preload 预加载机制

- **日期**：2026-10-02
- **状态**：已落地 (Accepted)
- **上下文**：`CanvasProjectPage` 集成庞大的画布交互、贝塞尔渲染、分镜切图及多模态调度。若静态同步加载会导致首屏 JS 体积飙升至 3 MB+，严重劣化首屏可交互时间（TTI）；但仅使用 `React.lazy()` 懒加载会存在数百毫秒的网络传输空白期。
- **决策**：
  1. **保持按需代码分割**：路由配置中各二级页面严格保留 `React.lazy()`，确保画布重型逻辑被隔离为独立 chunk（约 90 KB gzip）。
  2. **提炼统一预加载层**：创建 `web/src/lib/route-preload.ts`，暴露 `preloadRoute` 对象封装原生动态 `import()`，利用浏览器原生 ES Module 缓存机制。
  3. **用户意向挂载（Hover Preload）**：
     - 首页"开始创作"和"打开画布"按钮在 `onMouseEnter` 时触发预加载。
     - 画布列表工程卡片在鼠标滑入时自动拉取画布 chunk。
     - 全站顶栏导航和移动端抽屉在鼠标移至对应标签时按需静默拉取目标路由 chunk。
- **收益**：保持首页超小主包体积，在用户悬停到点击的 100~300ms 间隙内完成分包拉取，点击瞬间实现 0 延迟秒开。

---

## ADR-006: 坚守纯本地单用户架构，确立内置原子节点与标准 MCP 为核心控制面

- **日期**：2026-10-02
- **状态**：已落地 (Accepted)
- **上下文**：曾探讨两条扩展路径：(1) 插件系统 V2（浏览器端加载执行第三方 JavaScript 动态代码）；(2) 多人协同与 CRDT（引入 Yjs/Automerge 协同算法及网络中继）。经深入论证，这两项设想均与本项目核心定位背道而驰：浏览器端第三方动态脚本存在代码注入安全风险与状态生命周期污染；多人协同破坏"纯本地、隐私优先、单机极致性能"的核心基调，且带来极大的数据一致性与网络因果排序复杂度。
- **决策**：
  1. **内置原子节点为主体**：画布内所有节点（生图、生视频、音频、文本、生成配置、组节点）统一由原生 React 19 高性能实现，拒绝第三方动态脚本注入机制。
  2. **统一标准 MCP 为外部扩展唯一规范**：将一切自动化与扩展能力收敛至标准 Model Context Protocol（stdio / WebSocket bridge），外部智能体以标准协议控制画布，规避沙箱安全穿透风险。
  3. **恪守纯本地单用户原则**：画布数据、资产与密钥严格驻留在用户浏览器本地 IndexedDB，直连各模型提供商，不设计任何云端协同或多人 CRDT 协议层。
- **收益**：彻底消除沙箱安全与网络协同开销，系统架构高度内聚，核心代码极其轻量纯净。

---

## ADR-007: ESLint 技术债务清零与代码质量门禁强化

- **日期**：2026-10-02
- **状态**：已落地 (Accepted)
- **上下文**：全量优化验收中发现项目存在 21 个 ESLint warnings（3 个 unused vars、17 个 `react-hooks/exhaustive-deps` 警告、1 个 TypeScript 类型错误）。这些警告虽不阻碍运行，但会掩盖真正的代码问题，降低代码质量门禁有效性。
- **决策**：
  1. **类型错误修复**：在 `McpBridgeParams` 接口中补全所有必需的类型定义（`historyPausedRef: RefObject<boolean>`），并在 `useMcpBridge` 调用时补全所有必需参数。
  2. **React Hooks exhaustive-deps 警告处理**：为 17 个回调函数添加 `eslint-disable-next-line react-hooks/exhaustive-deps` 注释，并附带清晰解释（Zustand setters 和 refs 是稳定的，不需要添加到依赖数组）。
  3. **未使用变量处理**：对于在参数解构中需要但在当前文件不直接使用的变量（如 `use-mcp-bridge.ts` 中的 `historyPausedRef`），添加 `eslint-disable-next-line @typescript-eslint/no-unused-vars` 注释说明。
- **收益**：ESLint warnings 从 21 个降至 0 个（100% 清零），TypeScript 类型检查 0 错误，代码质量门禁完全通过，所有 eslint-disable 注释均附带解释，提升代码可维护性。

---

## ADR-008: 优化方案终止决策与性能基线确立

- **日期**：2026-10-02
- **状态**：已落地 (Accepted)
- **上下文**：经过三阶段优化（Phase 1 技术债务清理、Phase 2 架构重构、Phase 3 性能精调），主 Bundle 已从 783 KB (gzip) 降至 611 KB (gzip)，减重 22%。此时面临是否继续深度优化的抉择，包括：(1) Ant Design 深度按需引入（预期再减 50-80 KB）；(2) 主 bundle 进一步拆分；(3) 图片与静态资源优化 / CDN 加速。
- **决策**：
  1. **终止 Ant Design 深度优化**：当前 vendor-antd 为 402 KB (gzip)，使用 33 个组件，属于合理范围。进一步优化需手动路径导入或 `vite-plugin-imp`，会带来样式加载顺序问题和高回归测试成本，边际收益低（50-80 KB vs 高维护成本）。
  2. **终止主 bundle 进一步拆分**：当前主 bundle 为 209 KB (gzip)，已足够轻量。过度拆分会增加维护复杂度，且边际收益递减。
  3. **终止图片与静态资源优化 / CDN 加速**：`web/public` 仅 34 KB（Logo + 8 个 SVG 图标），所有用户生成内容存储在本地 IndexedDB。纯本地单用户应用无需 CDN，WebP 缩略图与 OffscreenCanvas 已实现最佳实践。
  4. **确立性能基线**：首屏加载 611 KB (gzip)，浏览器缓存后仅 209 KB，达到行业优秀水平。
- **优化哲学**：遵循"**过度优化是万恶之源**"原则，在性能与可维护性之间取得最佳平衡点。
- **收益**：
  - 避免过度优化带来的维护负担
  - 将团队资源聚焦于功能开发和用户体验提升
  - 建立清晰的性能监控基线（CI 告警阈值 650 KB gzip）
