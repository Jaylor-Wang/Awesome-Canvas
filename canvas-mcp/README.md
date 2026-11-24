# Awesome Canvas MCP Server (`canvas-mcp`)

Awesome Canvas 内置标准 **Model Context Protocol (MCP)** 服务端与轻量化 WebSocket 通信网关。

通过本地 stdio MCP 协议，外部命令行智能体（专属支持 **OMP** 与 **Antigravity**）可直接、高效、低延迟地操作与编排浏览器中的极限画布。

前端网页通过全双工 WebSocket 网关（`/canvas-bridge`）直连，工具调用端到端往返耗时低至毫秒级（约 2~10ms），并提供完整的前端 Undo/Redo 安全撤销保障。

---

## 一、架构概览

```
[OMP / Antigravity]
        │
   (stdio MCP)
        ▼
[canvas-mcp] (StdioServerTransport, --core 10原子工具)
        │
 (WebSocket /canvas-bridge, 127.0.0.1:17371)
        ▼
[浏览器画布 (React 19 + Undo 栈)]
```

- **服务端**：基于 `@modelcontextprotocol/sdk`，支持 stdio 通信。
- **网关**：内置 Express + `ws` WebSocket 服务，默认监听 `127.0.0.1:17371`。
- **只读零延迟**：`canvas_get_state` 与 Resources 直接从服务端内存快照读取，带单调 `revision` 缓存。
- **写操作原子化**：外部写操作统一通过 `canvas_apply_ops` 批量执行，并在前端生成撤销点。

---

## 二、本地构建与启动

在 `canvas-mcp` 目录下安装依赖并编译：

```bash
cd canvas-mcp
npm install
npm run build
npm start
```

网关启动后将监听 `http://127.0.0.1:17371`，并开启 `/canvas-bridge` WebSocket 服务。前端网页打开任意画布工程后将自动连接此网关。

需要排查连接与工具调用详情时，可开启 Debug 模式：

```bash
npm run debug
```

---

## 三、外部 Agent 接入配置（专属支持 OMP 与 Antigravity）

外部 Agent 推荐始终使用 `--core` 精简核心工具集（10 个高频原子操作），并配合标准 MCP Resources 读取画布，避免模型上下文臃肿。

开发与日常使用建议指定本仓库构建产物的绝对路径：
- Windows: `E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js`
- 对应调用命令：`node E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js mcp --core`

### 1. Antigravity（CLI / IDE / App）
在终端执行一行命令注册全局 MCP（会自动写入 `~/.gemini/config/mcp_config.json`）：

```bash
agy mcp add awesome-canvas -- node "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js" mcp --core
```

或手动编辑全局配置文件 `~/.gemini/config/mcp_config.json`（工作区级为 `.agents/mcp_config.json`）：

```json
{
  "mcpServers": {
    "awesome-canvas": {
      "command": "node",
      "args": [
        "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js",
        "mcp",
        "--core"
      ]
    }
  }
}
```

查看连接状态：
```bash
agy mcp list
```
（或在 `agy` 交互界面中输入 `/mcp` 查看实时状态。）

### 2. OMP (Open Agent Platform)
由于 OMP 用户配置（`~/.omp/agent/config.yml`）默认通常将 `mcp.enableProjectConfig` 设为 `false`，请直接在 OMP 用户级全局配置文件中添加：

```yaml
mcp:
  servers:
    awesome-canvas:
      command: "node"
      args:
        - "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js"
        - "mcp"
        - "--core"
```

---

## 四、MCP Resources 说明

外部 Agent 可直接通过标准 Resources URI 毫秒级读取实时画布上下文，无需占用 tool call 轮次：
- `canvas://current/state`：获取画布全部节点（ID、类型、标题、位置、尺寸、压缩元数据）、连线与视口信息（单调递增 `revision`）。
- `canvas://current/selection`：获取当前用户在画布中圈选或高亮选中的节点列表。

---

## 五、核心工具集 (`--core`)

| 工具名称 | 类别 | 简要说明 |
| :--- | :--- | :--- |
| `canvas_apply_ops` | 写入（主控） | **核心原子写工具**。批量加点/连线/改参/生成，回传包含各操作分配的 ID 明细 appliedOps。严禁拆分多次调用。 |
| `canvas_get_state` | 读取 | 获取当前画布状态快照（优先推荐读 MCP Resource `canvas://current/state`）。支持 `nodeTypes` 过滤与 `summaryOnly` 轻量概览。 |
| `canvas_create_generation_flow` | 编排 | 快速创建生成工作流（提示词节点 + 配置节点 + 连线）。支持 `promptNodeId` 节点复用、多模态语义连线（`references`）与相对锚点排版（`anchorNodeId`）。 |
| `canvas_run_generation` | 生成 | 触发指定配置节点的生图/生视频/生音频任务。 |
| `generation_get_status` | 查询 | 查询生成进度与状态。支持 `wait: true` 挂起等待至完成，减少 Agent 轮询。 |
| `canvas_list_projects` | 工程 | 列出用户本地浏览器存储的工程列表。 |
| `site_navigate` | 导航 | 切换前端路由页面。支持传 `projectId` 快速直达目标画布，或传 `path` 切换到 `/image`、`/video`、`/assets` 等页面。 |
| `prompts_search` | 模板 | 检索提示词模板库（生图/生视频），支持根据模板直接在画布创建节点。 |
| `assets_list` | 资产 | 列出用户本地资产库（参考图、视频、文本）。 |
| `assets_add` | 资产 | 将文本、图片或指定画布节点成果（`nodeId`）一键沉淀至用户资产库。 |

---

## 六、安全与撤销机制

1. **浏览器主控**：所有写操作仅在已打开的网页画布中执行。若未打开浏览器工程，工具将立刻返回清晰的 `[NO_CANVAS]` 提示，不产生任何脏数据。
2. **顶栏一键 Undo**：外部 Agent 每次批量修改后，前端顶栏均会显示「外部 Agent 已更新画布」撤销提示，支持按 `Ctrl+Z` 或点击按钮随时回滚。
3. **超时保护**：所有前端执行链路受严格的 120 秒超时监控保护，超时返回 `[TIMEOUT]` 错误。
