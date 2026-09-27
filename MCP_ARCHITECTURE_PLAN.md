# 标准 MCP 架构与统一外部 Agent 控制规划

本文档针对 Awesome Canvas 现存的内置 Agent 架构进行深度解剖，梳理现有工具资产与通信瓶颈，并制定将底层统一为**标准 MCP（Model Context Protocol）协议**的完整规划，实现由外部主流 Agent（如 Cursor、Claude Desktop、Cline、Windsurf、Zed 或自建 Agent）进行高响应、低延迟、标准化的画布控制。

---

## 一、背景与现状剖析

### 1.1 现状架构拓扑
当前项目的“内置 Agent”并非简单的前端提示词工程，而是一个横跨多进程、多协议的混合嵌套架构：

```txt
┌─────────────────────────────────────────────────────────────┐
│  前端浏览器 (Web React UI)                                   │
│  - 侧边栏 Agent 面板 (local-agent-panel.tsx)                 │
│  - 画布桥接器 (use-agent-bridge.ts & canvas-agent-ops.ts)     │
└─────────────────────────┬──▲────────────────────────────────┘
           HTTP /events   │  │ SSE 推送 tool_call / codex 事件
           REST 上报状态  ▼  │ 回传 /canvas/result
┌─────────────────────────┴──┴────────────────────────────────┐
│  本地守护进程 (canvas-agent: Node.js 独立包，默认端口 17371)   │
│  - HTTP Server (server/http.ts)                             │
│  - 状态与多客户端 Session (canvas/session.ts)                │
└─────────────────────────┬──▲────────────────────────────────┘
      spawn stdio / JSON-RPC│  │ 推理事件 / MCP 工具调用
                          ▼  │
┌─────────────────────────┴──┴────────────────────────────────┐
│  底层推理引擎：OpenAI Codex CLI (codex app-server --stdio)    │
│  - @openai/codex 启动的 app-server 子进程                    │
│  - 配置文件中动态注入 infinite-canvas MCP                   │
└─────────────────────────┬──▲────────────────────────────────┘
                          │  │ stdio MCP 协议
                          ▼  │
┌─────────────────────────┴──┴────────────────────────────────┐
│  子进程: canvas-agent mcp (server/mcp.ts)                   │
│  - 扮演 MCP Server，再 HTTP POST 回调 17371 端口             │
└─────────────────────────────────────────────────────────────┘
```

### 1.2 现存核心痛点
1. **调用链路过长，套娃中继严重**：
   一次画布写操作跨越 4 个独立进程与 3 种协议（JSON-RPC、stdio MCP、HTTP/SSE）。前端修改必须通过 SSE 接收 `tool_call`，再另起 HTTP POST 回传 `/canvas/result`，往返延迟高达 300ms ~ 800ms，且极易因网络抖动造成超时。
2. **深度绑定 Codex 私有协议**：
   `canvas-agent` 中超 60% 的代码用于维护 Codex app-server 子进程的会话生命周期、Turn 事件合并、权限审查及 Skill 草稿。
3. **外部 Agent 无法作为“一等公民”接入**：
   虽然存在 `canvas-agent mcp`，但其仅为本地 HTTP 服务的代理壳，外部 Agent 缺乏独立、轻量、高内聚的标准控制入口。

---

## 二、核心梳理

### 2.1 画布与站点工具清单梳理 (Tool Inventory)
项目中现有的 35 个工具能力完备，按职能与数据流划分为 4 大梯队：

| 类别 | 工具名称 | 触发执行端 | 是否涉及写操作 | 说明与核心参数 |
| :--- | :--- | :--- | :---: | :--- |
| **感知读取 (3个)** | `canvas_get_state` | Server 同步缓存 | 否 | 读取当前节点、连线、选区和视口（带内容压缩截断） |
| | `canvas_get_selection` | Server 同步缓存 | 否 | 读取当前选中的节点对象清单 |
| | `canvas_export_snapshot` | Server 同步缓存 | 否 | 获取未经截断的画布完整快照 |
| **画布原子与批量写 (12个)** | `canvas_apply_ops` | 浏览器前端 | **是** | **万能操作引擎**：支持批量 `add_node`、`update_node`、`delete_node`、`delete_connections`、`connect_nodes`、`set_viewport`、`select_nodes`、`run_generation` |
| | `canvas_create_node` | 浏览器前端 | **是** | 创建任意类型节点（text, image, config, video, audio） |
| | `canvas_create_text_node(s)`| 浏览器前端 | **是** | 单个或批量创建文本节点（标题、正文、脚本块） |
| | `canvas_create_config_node` | 浏览器前端 | **是** | 创建带生成参数的配置节点（可附带 autoRun） |
| | `canvas_update_node(_text)` | 浏览器前端 | **是** | 更新节点位置、尺寸、文本内容或 metadata |
| | `canvas_move_nodes` | 浏览器前端 | **是** | 移动一个或多个节点（绝对坐标或相对位移 dx/dy） |
| | `canvas_resize_node` | 浏览器前端 | **是** | 改变节点宽高尺寸 |
| | `canvas_delete_nodes` | 浏览器前端 | **是** | 批量删除节点及关联连线 |
| | `canvas_connect_nodes` | 浏览器前端 | **是** | 建立节点之间的连线关系 |
| | `canvas_select_nodes` | 浏览器前端 | **是** | 改变前端选中高亮状态 |
| | `canvas_set_viewport` | 浏览器前端 | **是** | 调整画布缩放比（k）与视口中心（x, y） |
| **高阶工作流生成 (7个)** | `canvas_create_generation_flow`| 浏览器前端 | **是** | 自动创建“提示词节点 + 配置节点 + 连线”，可直接 autoRun |
| | `canvas_create_image_prompt_flow` | 浏览器前端 | **是** | 快捷生图工作流封装 |
| | `canvas_generate_image/video/...` | 浏览器前端 | **是** | 一步到位创建节点并触发画布后台生图/生视频 |
| | `canvas_run_generation` | 浏览器前端 | **是** | 手动触发已有节点的生成动作 |
| | `generation_get_status` | 浏览器前端 | 否 | 查询任务生成状态（排队中、生成中、完成、失败） |
| **站点与素材 (10个)** | `site_navigate` | 浏览器前端 | **是** | 跳转到 `/canvas/:id`、`/image`、`/video`、`/assets` 等 |
| | `canvas_list_projects` | 浏览器前端 | 否 | 读取本地 `localforage` 画布工程列表 |
| | `workbench_image_*` | 浏览器前端 | **是** | 读取生图工作台配置 / 在工作台提交生图任务 |
| | `workbench_video_*` | 浏览器前端 | **是** | 读取视频工作台配置 / 在工作台提交生成任务 |
| | `prompts_search` | 浏览器前端 | 否 | 检索本地/在线提示词库 |
| | `assets_list / assets_add` | 浏览器前端 | **是** | 检索或新增“我的素材” |

### 2.2 外部 Agent 工具暴露优化策略
外部 Agent（如 Claude Desktop、Cursor）受限于 Context Window，工具过多容易引起决策幻觉。因此实行**分层暴露策略**：

1. **核心控制模式（Core Mode - 默认推荐，仅 10 个工具）**：
   - 读状态：`canvas_get_state`
   - 万能写：`canvas_apply_ops`
   - 高阶生成：`canvas_create_generation_flow`、`canvas_run_generation`、`generation_get_status`
   - 工程与路由：`canvas_list_projects`、`site_navigate`
   - 资产联动：`prompts_search`、`assets_list`、`assets_add`
2. **扩展模式（Extended Mode，全量 35 个）**：支持 `--full-tools` 命令行参数开启，用于细粒度自动化脚本或测试。
3. **MCP Resources 支持**：
   注册标准资源 `canvas://current/state`，允许外部 Agent 直接将画布状态注入上下文，省去显式 tool_call 往返。

### 2.3 传输层架构重构 (Transport Architecture)

针对浏览器沙箱与外部 CLI 之间的物理隔阂，采用 **“标准 MCP 服务端 + 内置全双工 WebSocket 网关”** 单进程方案：

```txt
┌─────────────────────────────────────────────────────────────┐
│ 外部 MCP Client (Cursor / Claude Desktop / Cline / Windsurf)│
└──────────────────────────────┬──────────────────────────────┘
                               │
                               │ ① 标准 MCP 协议 (stdio 或 Streamable HTTP)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│              Awesome Canvas MCP Server                      │
│                                                             │
│  ┌────────────────────────┐      ┌────────────────────────┐ │
│  │    MCP Protocol Core   │      │   WebSocket Hub        │ │
│  │    - tools/list        │ ◄──► │   - ws://127.0.0.1:    │ │
│  │    - tools/call        │      │     17371/canvas-bridge│ │
│  │    - resources/read    │      │   - 维护画布实时快照     │ │
│  └────────────────────────┘      └───────────┬────────────┘ │
└──────────────────────────────────────────────┼──────────────┘
                                               │
                                               │ ② 本地全双工 WebSocket
                                               │    - 毫秒级 tool_call 下发
                                               │    - 原路即时 ACK
                                               ▼
┌─────────────────────────────────────────────────────────────┐
│            浏览器前端 (Awesome Canvas Web)                   │
│  - useMcpBridge 单长连接                                     │
│  - 画布变更防抖上报（内存读取 0 延迟）                        │
│  - 接收 tool_call -> applyCanvasAgentOps -> 原路帧回传       │
└─────────────────────────────────────────────────────────────┘
```

#### 通信机制与性能对比
- **读取（`canvas_get_state`）**：前端防抖同步快照至 MCP Server 内存，外部 Agent 查询时直接由 Server 内存秒级输出（< 1ms），不再打扰浏览器渲染主线程。
- **写入（`canvas_apply_ops`）**：MCP Server 通过 WS 广播请求帧，前端单连接内完成修改并立即原路回传 ACK，端到端延迟控制在 **10~25ms**（较旧架构提升 10 倍以上）。

---

## 三、三大实施阶段规划

### 阶段一：协议与工具层收敛（MCP Server 核心化）

* **目标**：以官方 `@modelcontextprotocol/sdk` 为唯一协议基石，重构独立可用的 MCP Server 核心。
* **具体任务**：
  1. **重构 MCP Server 入口**：
     - 在 `canvas-agent/src/server/mcp.ts` 中基于 `McpServer` 规范化注册核心工具集与扩展工具集。
     - 支持 `stdio`（外部 Client 启动）与 `Streamable HTTP / SSE`（守护进程常驻）双通信模式。
  2. **标准化工具协议描述**：
     - 复用 `canvas/schemas.ts` 与 `canvas/operations.ts`，为所有工具添加严格的 Zod Schema 校验与清晰的 Markdown 参数说明。
  3. **实现 MCP Resources**：
     - 增加 `canvas://current/state` 与 `canvas://current/selection` 资源端点。
  4. **状态管理器改造**：
     - 抽象轻量级 `CanvasSessionManager`，剥离原有的 Codex Thread/Turn 逻辑，仅保留画布快照、客户端连接状态与未决请求（Pending Calls）。

---

### 阶段二：传输桥接层重构（轻量化 WebSocket 网关）

* **目标**：终结 HTTP + SSE + POST 的低效轮转，建立纯粹的全双工 WebSocket 桥接。
* **具体任务**：
  1. **MCP Server 端集成 WebSocket 网关**：
     - 在 `canvas-agent` 中引入轻量 WS 服务（支持 `ws` 库），监听 `ws://127.0.0.1:17371/canvas-bridge`。
     - 实现请求帧派发、超时控制（默认 10s）、并发锁与响应匹配机制。
  2. **前端实现 `useMcpBridge`**：
     - 新建 `web/src/pages/canvas/hooks/use-mcp-bridge.ts`，替换原先在 `local-agent-panel.tsx` 中散落的 SSE 与 Fetch 逻辑。
     - 画布状态变更时通过 WS 实时同步快照（带 300ms 防抖）。
     - 接收 `tool_call` 消息后，调用现有的 `applyCanvasAgentOps`，并通过同一 WS 信道即时回传执行结果。
  3. **事务与 Undo/Redo 保护**：
     - 确保外部 Agent 批量调用的每一个步骤都在前端生成原子快照，支持用户一键 Undo 撤销外部 Agent 的误操作。

---

### 阶段三：解耦瘦身与前端监控面板改造

* **目标**：彻底剥离沉重的私有运行时，前端转变为轻量透明的 MCP 协同监视器。
* **具体任务**：
  1. **代码瘦身与依赖剔除**：
     - 移除 `@openai/codex` 依赖。
     - 归档/清理 `canvas-agent/src/agent/` 下的 `codex-client.ts`、`claude.ts`、`codex-history.ts` 等专有适配文件，代码体积缩减 50% 以上。
  2. **前端面板转型（MCP Inspector）**：
     - 改造 `web/src/components/agent/local-agent-panel.tsx`：
       - 移除：内置对话输入框、思考级别选择器、Codex 模型列表、Skill 草稿提炼。
       - 保留并强化：**MCP 连接指示灯**、**外部 Agent 实时调用日志流水**、**安全审查模式（敏感写操作一键确认/自动放行开关）**、**受控画布切换**。
  3. **提供主流外部 Agent 接入指南**：
     - 编写 Cursor、Claude Desktop、Cline 等客户端的 `mcpServers` 一键配置片段，外部开发者即装即用。

---

## 四、验证标准与验收指标

1. **时延基准**：
   - `canvas_get_state` 响应时间 $\le 5\text{ms}$。
   - `canvas_apply_ops`（包含前端 DOM/Canvas 重绘与 ACK）响应时间 $\le 30\text{ms}$。
2. **规范度检查**：
   - 通过 MCP 官方 Inspector（`@modelcontextprotocol/inspector`）测试，所有 Tools 与 Resources 100% 格式合规。
3. **外部 Agent 联动验证**：
   - 在 Claude Desktop 或 Cursor 中输入“在当前画布上创建一个以赛博朋克为主题的文生图工作流”，外部 Agent 正确调用工具并在网页画布上即时呈现节点连线与生成结果。
