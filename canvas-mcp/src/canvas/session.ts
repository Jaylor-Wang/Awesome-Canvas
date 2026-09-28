import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import type { WebSocket } from "ws";

import { logger } from "../utils/logger.js";
import { buildCanvasToolRequest } from "./operations.js";
import type { ToolName } from "./schemas.js";
import { CanvasStateManager } from "./state-manager.js";
import { compactCanvasState, compactNode, isToolName, parseToolInput } from "./tools.js";
import { ToolDispatcher } from "./tool-dispatcher.js";

export const AGENT_PROTOCOL_VERSION = 6;
const SITE_TOOLS = new Set<ToolName>([
    "site_navigate",
    "canvas_list_projects",
    "workbench_image_get_config",
    "workbench_image_generate",
    "workbench_video_get_config",
    "workbench_video_generate",
    "prompts_search",
    "assets_list",
    "assets_add",
    "generation_get_status",
]);

/** 管理网页画布连接、状态同步和工具请求。 */
export class CanvasSession {
    private clients = new Map<string, ServerResponse>();
    private wsClients = new Map<string, WebSocket>();
    private clientFocusOrder = new Map<string, number>();
    private focusSequence = 0;
    private stateManager = new CanvasStateManager();
    private toolDispatcher = new ToolDispatcher();

    /** 获取当前目标网页的画布状态。 */
    private get canvasState() {
        return this.stateManager.getCurrent();
    }

    /** 获取当前是否已有连接的网页（SSE 或 WebSocket）。 */
    private get hasConnectedClients() {
        return this.clients.size > 0 || this.wsClients.size > 0;
    }

    /** 获取当前绑定或最近激活的网页客户端。 */
    private get targetClientId() {
        return this.stateManager.getTargetClientId() || this.wsClients.keys().next().value || "";
    }

    /** 返回 Canvas MCP 网关当前连接状态。 */
    health() {
        return {
            ok: true,
            protocolVersion: AGENT_PROTOCOL_VERSION,
            hasCanvas: this.stateManager.hasAnyState(),
            clients: this.clients.size + this.wsClients.size,
            wsClients: this.wsClients.size,
        };
    }
    /** 将焦点切换到指定网页，在多标签页场景下影响默认路由选择。 */
    setFocus(clientId: string) {
        if (!this.clients.has(clientId) && !this.wsClients.has(clientId)) return;
        this.clientFocusOrder.set(clientId, ++this.focusSequence);
        this.stateManager.setActive(clientId);
    }
    /** 激活客户端焦点（兼容旧方法名）。 */
    activateClient(clientId: string) {
        this.setFocus(clientId);
    }
    /** 接收网页上报的本地画布快照。 */
    updateState(snapshot: unknown, clientId?: string) {
        this.stateManager.update(clientId || "", snapshot);
    }

    /** 判断网页客户端是否仍连接到当前 Agent。 */
    hasClient(clientId: string) {
        return this.clients.has(clientId) || this.wsClients.has(clientId);
    }

    /** 注册新的 WebSocket 客户端。 */
    registerWsClient(clientId: string, ws: WebSocket) {
        this.wsClients.set(clientId, ws);
        this.stateManager.setActive(clientId);
        logger.info("WebSocket client registered", { clientId });
        ws.send(JSON.stringify({ action: "connected", clientId, version: AGENT_PROTOCOL_VERSION }));
    }

    /** 注销 WebSocket 客户端。 */
    unregisterWsClient(clientId: string) {
        this.wsClients.delete(clientId);
        this.stateManager.delete(clientId);
        this.toolDispatcher.clearClient(clientId);
        logger.info("WebSocket client unregistered", { clientId });
    }

    /** 处理来自 WebSocket 客户端的消息。 */
    handleWsMessage(clientId: string, rawData: string | Buffer) {
        try {
            const data = JSON.parse(rawData.toString()) as Record<string, unknown>;
            if (data.action === "ping") {
                const ws = this.wsClients.get(clientId);
                if (ws && ws.readyState === 1) ws.send(JSON.stringify({ action: "pong", time: Date.now() }));
                return;
            }
            if (data.action === "state_sync" && data.snapshot) {
                this.updateState(data.snapshot, clientId);
                return;
            }
            if (data.action === "tool_result") {
                this.toolDispatcher.resolveResult(clientId, {
                    requestId: String(data.requestId || ""),
                    result: data.result,
                    error: data.ok === false ? String(data.error || "tool failed") : undefined,
                });
                return;
            }
        } catch (error) {
            logger.warn("Invalid WebSocket message from client", { clientId, error });
        }
    }

    /** 读取指定网页上报的画布，避免提炼时受最近焦点或其他标签页影响。 */
    canvasStateForClient(clientId: string) {
        return this.stateManager.get(clientId);
    }
    /** 接收网页返回的工具调用结果（兼容旧方法名，返回成功标志）。 */
    resolveResult(clientId: string, body: { requestId?: string; error?: string; result?: unknown }) {
        this.toolDispatcher.resolveResult(clientId, body);
        return true;
    }


    /** 建立网页与 Canvas MCP 网关之间的 SSE 连接。 */
    openEvents(url: URL, res: ServerResponse) {
        const clientId = url.searchParams.get("clientId") || crypto.randomUUID();
        const statusOnly = url.searchParams.get("role") === "status";
        logger.info("SSE client connected", { clientId, statusOnly });
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        if (!statusOnly) {
            this.clients.set(clientId, res);
            if (!this.clientFocusOrder.has(clientId)) this.clientFocusOrder.set(clientId, 0);
            if (!this.stateManager.getActiveClientId()) {
                this.stateManager.setActive(clientId);
                this.clientFocusOrder.set(clientId, ++this.focusSequence);
            }
        }
        sendEvent(res, "hello", {
            ok: true,
            protocolVersion: AGENT_PROTOCOL_VERSION,
            clientId,
        });
        const timer = setInterval(() => sendEvent(res, "ping", { time: Date.now() }), 15000);
        res.on("close", () => {
            clearInterval(timer);
            logger.info("SSE client disconnected", { clientId, statusOnly });
            if (statusOnly || this.clients.get(clientId) !== res) return;
            this.clients.delete(clientId);
            this.clientFocusOrder.delete(clientId);
            this.stateManager.delete(clientId);
            this.toolDispatcher.clearClient(clientId);
            if (this.stateManager.getActiveClientId() === clientId) {
                const remaining = [...this.clients.keys()].sort((a, b) => (this.clientFocusOrder.get(b) || 0) - (this.clientFocusOrder.get(a) || 0))[0] || "";
                this.stateManager.setActive(remaining);
            }
        });
    }

    /** 校验工具参数并将调用分派到当前目标网页。 */
    async callTool(name: unknown, rawInput: unknown) {
        if (!isToolName(name)) throw new Error(`[INVALID_INPUT] 未知工具：${String(name)}`);
        logger.info("MCP tool called", { name, input: rawInput, targetClientId: this.targetClientId });
        const input = parseToolInput(name, rawInput) as Record<string, unknown>;
        
        // 只读工具直接读取内存快照，0ms 延迟，避免打扰前端
        if (name === "canvas_get_state") {
            const state = this.canvasState;
            if (!state) throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
            const requestedRevision = typeof input.revision === "number" ? input.revision : undefined;
            if (requestedRevision !== undefined && requestedRevision === state.revision) {
                return { unchanged: true, revision: state.revision };
            }
            return compactCanvasState(state);
        }
        if (name === "canvas_get_selection") {
            const state = this.canvasState;
            if (!state) throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
            const selected = (state.nodes || []).filter((node) => state.selectedNodeIds?.includes(node.id));
            return selected.map(compactNode);
        }
        if (name === "canvas_export_snapshot") {
            const state = this.canvasState;
            if (!state) throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
            return state;
        }

        if (SITE_TOOLS.has(name)) {
            if (!this.hasConnectedClients) throw new Error("[NO_CANVAS] 当前没有已连接网页，请先在浏览器打开画布");
            return await this.requestCanvasTool(name, input);
        }

        const state = this.canvasState;
        if (!state) throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
        const toolRequest = buildCanvasToolRequest(name, input, state);
        return await this.requestCanvasTool(toolRequest.name, toolRequest.input);
    }

    /** 分派工具调用请求到目标网页并等待结果返回。 */
    private async requestCanvasTool(name: ToolName, input: Record<string, unknown>) {
        const targetClientId = this.targetClientId;
        if (!this.hasClient(targetClientId)) throw new Error("[NO_CANVAS] 目标网页已断开连接");

        return await this.toolDispatcher.call(name, input, targetClientId, (clientId, payload) => {
            const ws = this.wsClients.get(clientId);
            if (ws && ws.readyState === 1) {
                ws.send(JSON.stringify(payload));
                return true;
            }
            const sseClient = this.clients.get(clientId);
            if (sseClient && !sseClient.destroyed) {
                sendEvent(sseClient, "tool_call", payload);
                return true;
            }
            return false;
        });
    }

    /** 提取当前画布状态的简化快照，用于 MCP Resources。 */
    getCanvasResource() {
        const state = this.canvasState;
        if (!state) return null;
        return compactCanvasState(state);
    }

    /** 提取当前选中节点的简化数据。 */
    getSelectionResource() {
        const state = this.canvasState;
        if (!state) return null;
        const selected = (state.nodes || []).filter((node) => state.selectedNodeIds?.includes(node.id));
        return selected.map(compactNode);
    }
}

function sendEvent(res: ServerResponse, type: string, data: unknown) {
    if (res.destroyed) return;
    try {
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch (error) {
        logger.warn("Failed to send SSE event", { type, error });
    }
}

