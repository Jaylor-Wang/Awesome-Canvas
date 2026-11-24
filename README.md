# Awesome Canvas

面向多模态 AI 创意探索与工作流编排的高性能极限画布工作台。

将无边界画布漫游、多模态生图/生视频/音频生成、参考图连接、局部重绘微调、外部 MCP 智能体调度以及资产管理深度融合在同一交互视口中。

---

## 核心特性

- **高性能极限画布**：纯原生 React 19 + 矩阵变换视口，支持无限级缩放、自由平移、贝塞尔连线、多选分组、框选缩放与鹰眼小地图。
- **多模态 AI 生成链路**：
  - **图像**：文生图、图生图、多参考图编排（ControlNet / IP-Adapter 范式）、局部重绘（Inpainting Mask 涂鸦）、九宫格分镜切图、超分辨率放大（Upscale）。
  - **视频与音频**：首尾帧生视频、参考图生视频、多通道音频合成与音视频参数自由配置。
  - **多引擎支持**：兼容标准 OpenAI 格式，全面适配主流云端 API、商业中转服务与自建模型网关。
- **标准 MCP 协议与外部智能体控制**：
  - 项目内置 **Canvas MCP Server (`canvas-mcp`)**，遵循标准 **Model Context Protocol (MCP)** 规范。
  - 专属支持 **OMP** 与 **Antigravity**，直接通过本地 stdio MCP 协议纳管并高效控制画布，毫秒级执行 10 个核心原子工具与实时 Resources 读取，并由前端顶栏提供完整的 Undo 撤销保护。
- **本地优先与数据安全**：
  - 核心工程、生成记录与媒体资产完全保存在浏览器本地（IndexedDB / LocalForage），保证创作数据隐私。
  - 支持工程 JSON 导入导出与 WebDAV 远程私有备份。

---

## 技术架构

```
Awesome-Canvas/
├── web/            # 前端核心工作台 (React 19 + Vite 7 + Tailwind 4 + Zustand 5 + Ant Design 6)
├── canvas-mcp/     # 内置 MCP Server 与全双工 WebSocket 网关 (@modelcontextprotocol/sdk)
├── canvas-proxy/   # 可选本地网络跨域转发工具 (仅在第三方 API 限制 CORS 时按需使用)
└── docs/           # 项目使用与架构文档

---

## 快速开始

### 前置要求
- Node.js >= 20
- npm / pnpm

### 本地启动

```bash
# 1. 克隆代码
git clone git@github.com:Jaylor-Wang/Awesome-Canvas.git
cd Awesome-Canvas

# 2. 启动前端工作台
cd web
npm install
npm run dev
```

启动后在浏览器中访问 `http://localhost:3000`。

### 外部 Agent (MCP) 接入

Awesome Canvas 专属支持并全面适配 **OMP** 与 **Antigravity** 两款智能体。

**第 1 步：启动本地 MCP 网关**
```bash
cd canvas-mcp
npm install
npm run build
npm start
```

**第 2 步：配置终端 Agent**

- **Antigravity（CLI / IDE / App）**：
  在终端一键注册（或写入 `~/.gemini/config/mcp_config.json`）：
```bash
agy mcp add awesome-canvas -- node "E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js" mcp --core
```

- **OMP (Open Agent Platform)**：
将示例保存到 OMP 的用户级配置 `~/.omp/agent/mcp.json`。如果已有 `mcpServers`，将 `awesome-canvas` 条目合并进去，保留其他服务器。
```json
{
  "mcpServers": {
    "awesome-canvas": {
      "command": "node",
      "args": ["E:/Github/Awesome-Canvas/canvas-mcp/dist/index.js", "mcp", "--core"]
    }
  }
}
```

保持浏览器打开画布工程，直接在终端对 OMP 或 Antigravity 发出指令即可操控画布！完整工具手册详见 [外部 Agent 接入文档](docs/content/docs/overview/mcp-omp-antigravity.zh-CN.mdx)。
首次进入可在右上角设置面板中配置自定义的 API `Base URL` 与 `API Key`，即可开始创作。
---

## 贡献者

- **[Jaylor-Wang](https://github.com/Jaylor-Wang)** (Owner & Sole Contributor)

---

## 许可证

本项目采用 [MIT License](LICENSE)。
