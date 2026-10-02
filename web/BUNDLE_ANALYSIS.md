# Awesome-Canvas 前端 Bundle 依赖与体积分析报告

**生成时间**: 2026-09-28
**分析工具**: `rollup-plugin-visualizer` (产物位于 `web/dist/stats.html`)
**打包环境**: Vite 7.3.6 + React 19.2.5 (Production Build)

---

## 1. 整体产物概览

| 产物文件 | 原始体积 (Rendered) | Gzip 压缩体积 | 描述 |
|---------|---------------------|---------------|------|
| `dist/assets/index-*.js` | 2,957.63 KB | 950.70 KB | 主应用代码与第三方库 Chunk |
| `dist/assets/index-*.css` | 102.36 KB | 17.86 KB | 全局与组件样式表 |
| `dist/assets/image-processing.worker-*.js` | 2.69 KB | 1.12 KB | Web Worker 独立图片处理线程产物 |
| `dist/index.html` | 1.11 KB | 0.62 KB | 入口 HTML |

---

## 2. 前 15 大第三方依赖分析 (按 Rendered Size 降序)

| 依赖库名称 | 原始体积 (Rendered) | Gzip 体积 | 占比说明 |
|-----------|--------------------|-----------|---------|
| **antd** | 1,116.4 KB | 332.4 KB | Ant Design UI 核心组件库 |
| **@rc-component** | 920.5 KB | 301.6 KB | Ant Design 底层基础行为组件 |
| **@codemirror** | 917.7 KB | 221.7 KB | 代码/JSON 编辑器核心及语言包 |
| **react-dom** | 548.2 KB | 95.9 KB | React 19 渲染运行时 |
| **motion-dom / motion** | 280.4 KB | 91.3 KB | 动画与交互驱动库 |
| **@lezer** | 224.4 KB | 67.8 KB | CodeMirror 语法解析引擎 |
| **react-router** | 218.9 KB | 47.4 KB | 路由库（含 DOM 与核心） |
| **@ant-design** | 180.2 KB | 73.4 KB | 图标与主题设计包 |
| **axios** | 123.8 KB | 43.4 KB | HTTP 请求库 |
| **tailwind-merge** | 99.9 KB | 16.5 KB | Tailwind 类名智能合并工具 |
| **localforage** | 96.2 KB | 19.3 KB | IndexedDB 本地持久化封装 |
| **@radix-ui** | 92.6 KB | 24.1 KB | 无样式原生 UI 组件（shadcn 底层） |
| **framer-motion** | 86.2 KB | 28.9 KB | 辅助平滑手势及弹簧动画 |
| **i18next** | 80.8 KB | 18.3 KB | 多语言国际化系统 |
| **@tanstack/react-query** | 77.8 KB | 21.5 KB | 异步请求与缓存状态管理 |

*注：项目业务源代码 `src/` 总计约 1,176.1 KB (Gzip: 297.7 KB)。*

---

## 3. 针对 `lucide-react` 与 `@radix-ui` 的专项评估

### 3.1 `lucide-react` 分析
- **实际体积**: 50.7 KB (Gzip 31.7 KB)
- **结论**: **无需额外重构**。
  - Vite 7 + Rollup 的 ESM Tree-shaking 表现优异。
  - 虽然代码中采用 `import { Video, Group, ... } from "lucide-react"` 解构导入，但 Rollup 仅将实际被使用的图标打包进 Chunk，没有全量引入几千个图标（若全量导入将超过 2.5 MB）。当前仅 50 KB，对整体 2.9 MB 的产物影响不足 1.7%。

### 3.2 `@radix-ui` 分析
- **实际体积**: 92.6 KB (Gzip 24.1 KB)
- **子包分布**:
  - `@radix-ui/react-select`: 47.5 KB (Gzip 9.5 KB)
  - `@radix-ui/react-popper`: 10.6 KB (Gzip 3.1 KB)
  - `@radix-ui/react-dismissable-layer`: 8.3 KB (Gzip 1.9 KB)
  - `@radix-ui/react-focus-scope`: 7.6 KB (Gzip 2.1 KB)
  - 其他基础工具包 (slot, primitive, collection 等): 共 ~18 KB
- **结论**: **保持当前现状**。
  - 项目中 shadcn UI 的 Select / Dropdown 等轻量组件依附于 `@radix-ui`，整体仅占用 92 KB，无未引用的多余子包，体积非常健康。

---

## 4. 未来进阶优化建议（下阶段参考）

1. **路由与功能级 Code Splitting (按需分包)**：
   - 目前所有页面均打包在单个 `index-*.js`（2.95 MB）中。
   - 建议在下一阶段对 `CodeMirror`（~917 KB）与非主路径页面（如 `/assets`, `/prompts`, `/settings`）进行 `React.lazy` 动态导入，预计能将首屏主画布 Chunk 体积直接降低 **35% ~ 45%**。
2. **Ant Design 样式与组件按需提取**：
   - 针对 `@rc-component` 与 `antd` 的使用场景，可在后续通过 Rollup `manualChunks` 将 `vendor-antd` 与 `vendor-codemirror` 独立拆出，利用浏览器长期缓存。

---

## 5. CodeMirror 与非首屏路由按需懒加载实施效果（已落地）

针对非首屏关键路径的 `CodeMirror` 与次要页面，已开启路由级与组件级 `React.lazy`：
1. **组件级懒加载**: `ModelScriptEditor`（依赖 `@uiw/react-codemirror` 与 `@codemirror/lang-javascript`）在 `ChannelEditorDrawer` 中通过 `React.lazy` 按需动态引入，仅当用户实际点击模型脚本配置时才拉取该 Chunk。
2. **路由级懒加载**: `router.tsx` 中除 `HomePage` 之外的二级路由（`/config`, `/assets`, `/image`, `/video`, `/mcp`, `/canvas`, `/canvas/:id`, `*`）均采用 `React.lazy` + `<Suspense fallback={null}>`。

### 分包体积对比

| 指标 | 优化前 | 优化后 | 收益 |
|---|---|---|---|
| **首屏主应用入口 Chunk (`index-*.js`)** | 2,958.40 KB | **1,730.82 KB** | **减少 1,227.58 KB (-41.5%)** |
| **主入口 Gzip 体积** | 950.95 KB | **568.12 KB** | **压缩包缩减 382.83 KB (-40.3%)** |
| **CodeMirror 编辑器独立 Chunk** | 包含在主入口 | **515.96 KB** (Gzip 173.43 KB) | 完全剥离至按需异步加载 |
| **画布工程独立 Chunk (`project-*.js`)** | 包含在主入口 | **478.88 KB** (Gzip 142.34 KB) | 独立按需分包 |

---

## 6. Phase 1 Bundle 深度优化与分块实测 (2026-10-01 落地)

### 6.1 落地优化项
1. **消除动态导入冲突**：将 `canvas-node-generation.ts` 和 `use-asset-store.ts` 中混用的动态 `import()` 收敛为标准静态导入，消除 Rollup 重复打包与不可预测 Chunk 泄露。
2. **彻底移除 motion 依赖**：将 `canvas-side-panel.tsx` 中侧边栏展开/收起过渡替换为原生 CSS 过渡，完全卸载 `motion` 依赖包（-4 packages）。
3. **二级路由按需分包补齐**：恢复 `router.tsx` 页面级 `React.lazy` + `<Suspense fallback={null}>`，将 3450 行的画布核心 `project.tsx` 及各个子工作台剥离为按需 Chunk。
4. **Ant Design 专属 Vendor 缓存块**：在 Vite `build.rollupOptions.output.manualChunks` 中将 `antd`、`@ant-design` 与 `@rc-component` 独立打包为 `vendor-antd.js`，实现浏览器长期强缓存。

### 6.2 最终优化对比

| 指标 | 优化前 (主分支初始) | Phase 1 优化后 | 收益 |
|---|---|---|---|
| **首屏主应用入口 Chunk (`index-*.js`)** | 2,458.42 kB | **631.17 kB** | **减少 1,827.25 kB (-74.3%)** |
| **主入口 Gzip 压缩体积** | 783.12 kB | **207.69 kB** | **缩减 575.43 kB (-73.5%)** |
| **画布工程独立 Chunk (`project-*.js`)** | 打包在主入口 | **332.62 kB** (Gzip 93.38 kB) | 独立异步按需分包 |
| **UI 库独立缓存 Chunk (`vendor-antd-*.js`)** | 打包在主入口 | **1,228.30 kB** (Gzip 401.75 kB) | 独立长期 HTTP 强缓存 |
| **motion 依赖包** | 280 kB (Gzip 91 kB) | **0 kB (完全移除)** | 消除冗余运行时与内存占用 |
