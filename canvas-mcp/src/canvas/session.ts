import crypto from "node:crypto";
import type { ServerResponse } from "node:http";
import type { WebSocket } from "ws";

import { logger } from "../utils/logger.js";
import { buildCanvasToolRequest } from "./operations.js";
import type { ToolName } from "./schemas.js";
import { CanvasStateManager } from "./state-manager.js";
import { compactCanvasState, compactNode, isToolName, parseToolInput } from "./tools.js";
import { ToolDispatcher } from "./tool-dispatcher.js";
import { WebSocketBridge } from "./websocket-bridge.js";
import { SseBridge } from "./sse-bridge.js";

export type McpErrorCode = "NO_CANVAS" | "RATE_LIMIT" | "MODERATION_BLOCKED" | "INVALID_PARAM" | "TIMEOUT";

/** 具备结构化自愈建议的 MCP 工具调用错误。 */
export class McpToolError extends Error {
    code: McpErrorCode;
    suggestion: string;
    recoverable: boolean;

    constructor(code: McpErrorCode, message: string, suggestion: string, recoverable = true) {
        super(`[${code}] ${message}。建议：${suggestion}`);
        this.name = "McpToolError";
        this.code = code;
        this.suggestion = suggestion;
        this.recoverable = recoverable;
    }

    toJSON() {
        return {
            error: true,
            code: this.code,
            message: this.message,
            suggestion: this.suggestion,
            recoverable: this.recoverable,
        };
    }
}

export const AGENT_PROTOCOL_VERSION = 6;
const SITE_TOOLS = new Set<ToolName>([
    "site_navigate",
    "canvas_list_projects",
    "prompts_search",
    "assets_list",
    "assets_add",
    "generation_get_status",
]);

export type CanvasSessionOptions = {
    getToolTimeoutMs?: () => number;
};

/** 管理网页画布连接、状态同步和工具请求。 */
export class CanvasSession {
    private sseBridge = new SseBridge();
    private wsBridge = new WebSocketBridge();
    private clientFocusOrder = new Map<string, number>();
    private focusSequence = 0;
    private stateManager = new CanvasStateManager();
    private toolDispatcher: ToolDispatcher;

    constructor(options?: CanvasSessionOptions) {
        this.toolDispatcher = new ToolDispatcher(options?.getToolTimeoutMs);
        this.wsBridge.onMessage("state_sync", (clientId, data) => {
            if (data.snapshot) {
                this.updateState(data.snapshot, clientId);
            }
        });
        this.wsBridge.onMessage("activate", (clientId) => this.activateClient(clientId));
        this.wsBridge.onMessage("tool_result", (clientId, data) => {
            const payload: { requestId?: string; error?: string; result?: unknown } = {
                requestId: String(data.requestId || ""),
            };
            if (data.result !== undefined) payload.result = data.result;
            if (data.ok === false) payload.error = String(data.error || "tool failed");
            this.toolDispatcher.resolveResult(clientId, payload);
        });
        this.wsBridge.onDisconnect((clientId) => this.handleClientDisconnect(clientId));
        this.sseBridge.onConnect((clientId) => {
            if (!this.clientFocusOrder.has(clientId)) this.clientFocusOrder.set(clientId, 0);
            if (!this.stateManager.getActiveClientId()) {
                this.setFocus(clientId);
            }
        });
        this.sseBridge.onDisconnect((clientId) => this.handleClientDisconnect(clientId));
    }

    private handleClientDisconnect(clientId: string) {
        const wasActive = this.stateManager.getActiveClientId() === clientId;
        this.clientFocusOrder.delete(clientId);
        this.stateManager.delete(clientId);
        this.toolDispatcher.clearClient(clientId);
        if (wasActive) {
            const remaining = this.stateManager.getClientIds().filter((id) => this.hasClient(id));
            remaining.sort((a, b) => (this.clientFocusOrder.get(b) || 0) - (this.clientFocusOrder.get(a) || 0));
            if (remaining[0]) this.stateManager.setActive(remaining[0]);
        }
    }

    /** 获取当前目标网页的画布状态。 */
    private get canvasState() {
        return this.stateManager.getCurrent();
    }

    /** 获取当前是否已有连接的网页（SSE 或 WebSocket）。 */
    private get hasConnectedClients() {
        return this.sseBridge.size > 0 || this.wsBridge.size > 0;
    }

    /** 获取当前绑定或最近激活的网页客户端。 */
    private get targetClientId() {
        return this.stateManager.getTargetClientId() || this.wsBridge.getClientIds()[0] || "";
    }

    /** 返回 Canvas MCP 网关当前连接状态。 */
    health() {
        return {
            ok: true,
            protocolVersion: AGENT_PROTOCOL_VERSION,
            hasCanvas: this.stateManager.hasAnyState(),
            clients: this.sseBridge.size + this.wsBridge.size,
            wsClients: this.wsBridge.size,
        };
    }
    /** 将焦点切换到指定网页，在多标签页场景下影响默认路由选择。 */
    setFocus(clientId: string) {
        if (!this.sseBridge.has(clientId) && !this.wsBridge.has(clientId)) return;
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
        return this.sseBridge.has(clientId) || this.wsBridge.has(clientId);
    }

    /** 注册新的 WebSocket 客户端。 */
    registerWsClient(clientId: string, ws: WebSocket) {
        this.wsBridge.register(clientId, ws, AGENT_PROTOCOL_VERSION);
    }

    /** 注销 WebSocket 客户端。 */
    unregisterWsClient(clientId: string) {
        this.wsBridge.unregister(clientId);
    }

    /** 处理来自 WebSocket 客户端的消息。 */
    handleWsMessage(clientId: string, rawData: string | Buffer) {
        this.wsBridge.handleMessage(clientId, rawData);
    }


    /** 读取指定网页上报的画布，避免提炼时受最近焦点或其他标签页影响。 */
    canvasStateForClient(clientId: string) {
        return this.stateManager.get(clientId);
    }
    /** 接收网页返回的工具调用结果（返回是否匹配到待处理请求）。 */
    resolveResult(clientId: string, body: { requestId?: string; error?: string; result?: unknown }) {
        return this.toolDispatcher.resolveResult(clientId, body);
    }


    /** 建立网页与 Canvas MCP 网关之间的 SSE 连接。 */
    openEvents(url: URL, res: ServerResponse) {
        const clientId = url.searchParams.get("clientId") || crypto.randomUUID();
        const statusOnly = url.searchParams.get("role") === "status";
        this.sseBridge.connect(
            clientId,
            res,
            [{ type: "hello", payload: { ok: true, protocolVersion: AGENT_PROTOCOL_VERSION, clientId } }],
            { statusOnly }
        );
    }

    /** 校验工具参数并将调用分派到当前目标网页。 */
    async callTool(name: unknown, rawInput: unknown) {
        if (!isToolName(name)) {
            throw new McpToolError("INVALID_PARAM", `未知工具：${String(name)}`, "请调用工具列表中的标准工具");
        }
        logger.info("MCP tool called", { name, input: rawInput, targetClientId: this.targetClientId });
        let input: Record<string, unknown>;
        try {
            input = parseToolInput(name, rawInput) as Record<string, unknown>;
        } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            throw new McpToolError("INVALID_PARAM", `参数校验失败：${detail}`, "请对照该工具的 schema 修正参数类型与必填项后重试");
        }

        // 只读工具直接读取内存快照，0ms 延迟，避免打扰前端
        if (name === "canvas_get_state") {
            const state = this.canvasState;
            if (!state) {
                throw new McpToolError("NO_CANVAS", "当前没有已连接画布", "请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启，然后在客户端重试");
            }
            const requestedRevision = typeof input.revision === "number" ? input.revision : undefined;
            if (requestedRevision !== undefined && requestedRevision === state.revision) {
                return { unchanged: true, revision: state.revision };
            }
            return compactCanvasState(state, input as Parameters<typeof compactCanvasState>[1]);
        }
        if (name === "canvas_get_selection") {
            const state = this.canvasState;
            if (!state) {
                throw new McpToolError("NO_CANVAS", "当前没有已连接画布", "请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启，然后在客户端重试");
            }
            const selected = (state.nodes || []).filter((node) => state.selectedNodeIds?.includes(node.id));
            return selected.map(compactNode);
        }
        if (name === "canvas_export_snapshot") {
            const state = this.canvasState;
            if (!state) {
                throw new McpToolError("NO_CANVAS", "当前没有已连接画布", "请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启，然后在客户端重试");
            }
            return state;
        }

        if (SITE_TOOLS.has(name)) {
            if (!this.hasConnectedClients) {
                throw new McpToolError("NO_CANVAS", "当前没有已连接网页", "请先在浏览器打开 http://localhost:3000 进入画布或任意工作台页面");
            }
            return await this.requestCanvasTool(name, input);
        }

        const state = this.canvasState;
        if (!state) {
            throw new McpToolError("NO_CANVAS", "当前没有已连接画布", "请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启，然后在客户端重试");
        }
        const toolRequest = buildCanvasToolRequest(name, input, state);
        return await this.requestCanvasTool(toolRequest.name, toolRequest.input);
    }

    /** 分派工具调用请求到目标网页并等待结果返回。 */
    private async requestCanvasTool(name: ToolName, input: Record<string, unknown>) {
        const targetClientId = this.targetClientId;
        if (!this.hasClient(targetClientId)) {
            throw new McpToolError("NO_CANVAS", "目标网页已断开连接", "网页可能已刷新或关闭，请确认浏览器画布处于打开状态后重试");
        }

        return await this.toolDispatcher.call(name, input, targetClientId, (clientId, payload) => {
            if (this.wsBridge.has(clientId)) {
                return this.wsBridge.send(clientId, payload);
            }
            if (this.sseBridge.has(clientId)) {
                return this.sseBridge.send(clientId, "tool_call", payload);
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

