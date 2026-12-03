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
  - 画布工程、生成记录与媒体资产由本机网关保存在磁盘，默认写入仓库的 `Assets` 目录。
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

# 2. 安装并启动本机网关（保持终端运行）
cd canvas-mcp
npm ci
npm run build
npm start
```

```bash
# 3. 在另一个终端进入仓库的 web 目录并启动前端
cd web
npm install
npm run dev
```

启动后在浏览器中访问 `http://localhost:3000`。

工程文档保存在仓库的 `Assets/<工程 ID>/project.json`，生成文件按类型保存在同一工程下。网关可通过 `CANVAS_ASSETS_DIR` 指定其他目录，重启时会继续使用配置的路径。旧浏览器工程不参与自动迁移。应用内删除工程会将其从列表移除，磁盘文件保留。GitHub Pages 和静态 Web ZIP 仍需连接本机网关；自定义端口可在「本地存储」中配置。

新版 Docker 构建内置网关。仓库的 Compose 配置仅向本机发布 `127.0.0.1:3000`，并将宿主机 `./Assets` 挂载到容器的 `/app/Assets`，重建容器后数据仍保留。使用 `docker run` 时，需显式绑定回环端口并挂载 `/app/Assets`。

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
