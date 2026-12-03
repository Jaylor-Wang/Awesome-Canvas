import i18n from "@/i18n";
import type { CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import { resolveGatewayWsUrl } from "@/services/gateway-endpoint";

type McpConfigResponse = {
    ok?: boolean;
    protocolVersion?: number;
    url?: string;
    token?: string;
    hasToken?: boolean;
    mode?: "core" | "all";
    timeoutSeconds?: number;
};
const AGENT_MESSAGE_ASSET_PATTERN = /^agent-asset:([a-f0-9]{64})\/([a-f0-9]{64}\.(?:gif|jpe?g|png|webp))$/;

export class McpApiError<T = unknown> extends Error {
    constructor(
        readonly status: number,
        readonly response: T & { code?: string; error?: string; msg?: string },
    ) {
        super(response.error || response.msg || i18n.t("common.requestFailed", "Request failed"));
        this.name = "McpApiError";
    }
}
export { McpApiError as AgentApiError };

export type BridgeToolCall = { requestId: string; name: string; input: Record<string, unknown> };
export type BridgeToolCallHandler = (call: BridgeToolCall) => void;
export type BridgeDisconnectInfo = { code?: number; reason?: string };

export type CanvasBridgeCallbacks = {
    onConnected?: (info: { clientId: string; version?: number }) => void;
    onDisconnected?: (info?: BridgeDisconnectInfo) => void;
    onToolCall?: BridgeToolCallHandler;
};

let activeBridgeSocket: WebSocket | null = null;
let activeCallbacks: CanvasBridgeCallbacks | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function clearHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

/** 建立前端到本地 Canvas MCP Server 的全双工 WebSocket 长连接。 */
export function connectCanvasBridge(endpoint: string, token: string, clientId: string, callbacks?: CanvasBridgeCallbacks | BridgeToolCallHandler) {
    disconnectCanvasBridge();
    activeCallbacks = typeof callbacks === "function" ? { onToolCall: callbacks } : callbacks || null;
    try {
        const wsUrl = resolveGatewayWsUrl(endpoint, `/canvas-bridge?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}`);
        const ws = new WebSocket(wsUrl);
        activeBridgeSocket = ws;

        ws.onopen = () => {
            clearHeartbeat();
            heartbeatTimer = setInterval(() => {
                if (activeBridgeSocket?.readyState === WebSocket.OPEN) {
                    try {
                        activeBridgeSocket.send(JSON.stringify({ action: "ping" }));
                    } catch {
                        ws.close();
                    }
                }
            }, 15000);
        };

        ws.onmessage = (event) => {
            if (activeBridgeSocket !== ws) return;
            try {
                const data = JSON.parse(String(event.data || "{}")) as {
                    action?: string;
                    requestId?: string;
                    name?: string;
                    input?: Record<string, unknown>;
                    clientId?: string;
                    version?: number;
                };
                if (data.action === "connected") {
                    activeCallbacks?.onConnected?.({ clientId: data.clientId || clientId, version: data.version });
                } else if (data.action === "tool_call" && data.requestId && data.name) {
                    activeCallbacks?.onToolCall?.({ requestId: data.requestId, name: data.name, input: data.input || {} });
                }
            } catch (error) {
                if (import.meta.env.DEV) {
                    console.warn("[canvas-mcp] Failed to parse WebSocket message", error);
                }
            }
        };

        ws.onclose = (event) => {
            if (activeBridgeSocket === ws) {
                activeBridgeSocket = null;
                clearHeartbeat();
                activeCallbacks?.onDisconnected?.({ code: event.code, reason: event.reason });
            }
        };

        ws.onerror = () => {
            if (activeBridgeSocket === ws) {
                if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                    ws.close();
                } else {
                    activeBridgeSocket = null;
                    clearHeartbeat();
                    activeCallbacks?.onDisconnected?.();
                }
            }
        };
    } catch {
        activeBridgeSocket = null;
        clearHeartbeat();
        activeCallbacks?.onDisconnected?.();
    }
}

/** 断开 Canvas Bridge WebSocket 连接。 */
export function disconnectCanvasBridge() {
    clearHeartbeat();
    if (activeBridgeSocket) {
        const socket = activeBridgeSocket;
        activeBridgeSocket = null;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close();
        }
    }
    activeCallbacks = null;
}

/** 通过 WebSocket 毫秒级上报画布快照。若未连接则返回 false。 */
function sendBridgeState(snapshot: CanvasAgentSnapshot | null): boolean {
    if (!activeBridgeSocket || activeBridgeSocket.readyState !== WebSocket.OPEN) return false;
    try {
        activeBridgeSocket.send(JSON.stringify({ action: "state_sync", snapshot }));
        return true;
    } catch {
        return false;
    }
}

/** 通过 WebSocket 毫秒级回传工具调用结果。若未连接则返回 false。 */
function sendBridgeToolResult(requestId: string, result?: unknown, error?: string): boolean {
    if (!activeBridgeSocket || activeBridgeSocket.readyState !== WebSocket.OPEN) return false;
    try {
        activeBridgeSocket.send(JSON.stringify({ action: "tool_result", requestId, ok: !error, result, error }));
        return true;
    } catch {
        return false;
    }
}

export async function postState(endpoint: string, token: string, clientId: string, snapshot: CanvasAgentSnapshot | null) {
    if (sendBridgeState(snapshot)) return true;
    try {
        const response = await fetch(`${endpoint}/canvas/state?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(snapshot ? { ...snapshot, hasCanvas: true } : { hasCanvas: false }),
        });
        return response.ok;
    } catch {
        return false;
    }
}

export async function activateAgentClient(endpoint: string, token: string, clientId: string) {
    if (activeBridgeSocket?.readyState === WebSocket.OPEN) {
        try {
            activeBridgeSocket.send(JSON.stringify({ action: "activate" }));
            return true;
        } catch {
            // Fall back to the HTTP endpoint if the socket is closing.
        }
    }
    try {
        const response = await fetch(`${endpoint}/canvas/activate?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}`, { method: "POST" });
        return response.ok;
    } catch {
        return false;
    }
}

export async function postToolResult(endpoint: string, token: string, clientId: string, body: { requestId: string; result?: unknown; error?: string }) {
    if (sendBridgeToolResult(body.requestId, body.result, body.error)) return;
    await fetchAgentJson(endpoint, token, `/canvas/result?clientId=${encodeURIComponent(clientId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

export function resolveAgentMessageAssetUrl(endpoint: string, token: string, value: string) {
    const match = AGENT_MESSAGE_ASSET_PATTERN.exec(value);
    if (!match) return value.startsWith("agent-asset:") ? "" : value;
    const baseUrl = endpoint.trim().replace(/\/$/, "");
    return baseUrl && token ? `${baseUrl}/agent/message-assets/${match[1]}/${match[2]}?token=${encodeURIComponent(token)}` : "";
}

export async function fetchAgentJson<T>(endpoint: string, token: string, path: string, init?: RequestInit) {
    const url = `${endpoint}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
    const res = await fetch(url, init);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string; msg?: string };
    if (!res.ok) throw new McpApiError(res.status, data);
    return data;
}

export async function discoverAgentConfig(endpoint: string) {
    try {
        const res = await fetch(`${endpoint}/config`);
        if (!res.ok) return null;
        const data = (await res.json()) as McpConfigResponse;
        return data.ok ? data : null;
    } catch {
        return null;
    }
}
