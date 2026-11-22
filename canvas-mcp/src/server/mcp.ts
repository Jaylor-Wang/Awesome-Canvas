import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { coreToolNames, MCP_RESOURCES, toolDescriptions, toolInputSchemas, toolNames, type ToolName } from "../canvas/schemas.js";
import { AGENT_PROMPT, loadConfig, type CanvasAgentConfig, VERSION } from "../config.js";

type CanvasAgentResponse = { ok?: boolean; result?: unknown; error?: string };

/** 判断当前 MCP 运行模式：CLI 参数 > 环境变量 > 本地配置文件 mode（默认 core）。 */
export function resolveMcpToolNames(config?: Pick<CanvasAgentConfig, "mode">, argv = process.argv.slice(2), env = process.env): readonly ToolName[] {
    if (argv.includes("--core")) return coreToolNames;
    if (argv.includes("--all")) return toolNames;
    const envMode = env.CANVAS_MCP_MODE?.toLowerCase();
    if (envMode === "core") return coreToolNames;
    if (envMode === "all") return toolNames;
    return config?.mode === "all" ? toolNames : coreToolNames;
}

/** 启动通过标准输入输出通信的 MCP 服务。 */
export async function startMcpServer() {
    const config = loadConfig(true);
    const server = new McpServer({ name: "canvas-agent", version: VERSION }, { instructions: AGENT_PROMPT });
    const registeredTools = resolveMcpToolNames(config);
    registeredTools.forEach((name) => {
        registerCanvasTool(server, config, name);
    });
    registerCanvasResources(server, config);
    await server.connect(new StdioServerTransport());
}

/** 向 MCP Server 注册标准只读资源（如画布快照和当前选区）。 */
function registerCanvasResources(server: McpServer, config: CanvasAgentConfig) {
    const { canvasState, canvasSelection } = MCP_RESOURCES;
    server.registerResource(canvasState.name, canvasState.uri, { description: canvasState.description, mimeType: canvasState.mimeType }, async (uri) => {
        const result = await fetchCanvasAgentResource(config, "state");
        return { contents: [{ uri: uri.href, text: JSON.stringify(result, null, 2), mimeType: canvasState.mimeType }] };
    });
    server.registerResource(canvasSelection.name, canvasSelection.uri, { description: canvasSelection.description, mimeType: canvasSelection.mimeType }, async (uri) => {
        const result = await fetchCanvasAgentResource(config, "selection");
        return { contents: [{ uri: uri.href, text: JSON.stringify(result, null, 2), mimeType: canvasSelection.mimeType }] };
    });
}

/** 向 MCP Server 注册单个 Canvas Agent 工具。 */
function registerCanvasTool(server: McpServer, config: CanvasAgentConfig, name: ToolName) {
    const schema = toolInputSchemas[name];
    server.registerTool(name, { description: toolDescriptions[name], inputSchema: schema.shape }, async (input: unknown) => {
        const result = await postCanvasAgentTool(config, name, schema.parse(input));
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    });
}

/** 将 MCP 工具调用转发到本地 Canvas Agent HTTP 服务。 */
async function postCanvasAgentTool(config: CanvasAgentConfig, name: ToolName, input: unknown) {
    const res = await fetch(`${config.url}/api/tools`, { method: "POST", headers: { "content-type": "application/json", "x-canvas-agent-token": config.token }, body: JSON.stringify({ name, input }) });
    const body = (await res.json()) as CanvasAgentResponse;
    if (!body.ok) throw new Error(body.error || "tool call failed");
    return body.result;
}

/** 从本地 Canvas Agent HTTP 服务获取只读资源数据。 */
async function fetchCanvasAgentResource(config: CanvasAgentConfig, key: "state" | "selection") {
    const res = await fetch(`${config.url}/api/resources/${key}`, { headers: { "x-canvas-agent-token": config.token } });
    const body = (await res.json()) as CanvasAgentResponse;
    if (!body.ok) throw new Error(body.error || `fetch resource ${key} failed`);
    return body.result;
}
