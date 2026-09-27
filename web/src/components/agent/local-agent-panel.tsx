import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { App, Button, Tooltip } from "antd";
import dayjs from "dayjs";
import { Bot, Cpu, PanelRightClose, PlugZap, Terminal, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { readAgentUrlBootstrap } from "@/lib/agent/agent-url-bootstrap";
import { canvasThemes } from "@/lib/canvas-theme";
import { randomId } from "@/lib/utils";
import { useThemeStore } from "@/stores/use-theme-store";
import { useAgentStore, type AgentCanvasContext, type AgentEventLog, type AgentPendingToolCall } from "@/stores/use-agent-store";
import type { CanvasAgentOp, CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import { isSiteTool, runSiteTool } from "@/lib/agent/agent-site-tools";
import { activateAgentClient, connectCanvasBridge, disconnectCanvasBridge, discoverAgentConfig, postState, postToolResult } from "@/services/api/canvas-agent";
import { AgentConnectView } from "./agent-connect-view";
import { parseEventData, toolName } from "./agent-event-formatters";
import { AgentLogView } from "./agent-log-view";
import { AgentPanelTabs } from "./agent-panel-tabs";

const DEFAULT_AGENT_URL = "http://127.0.0.1:17371";
const AGENT_PROTOCOL_VERSION = 6;
const rt = (key: string, options?: Record<string, unknown>) => i18n.t(`agent.runtime.${key}`, options);

type AgentHelloEvent = {
    ok?: boolean;
    protocolVersion?: number;
    clientId?: string;
};

function formatLogContent(value: unknown): string {
    if (typeof value === "string") return value;
    if (value && typeof value === "object") {
        try {
            return JSON.stringify(value, null, 2);
        } catch {
            return String(value);
        }
    }
    return String(value ?? "");
}

export function LocalAgentPanel({ headless, autoConnect }: { embedded?: boolean; headless?: boolean; autoConnect?: boolean }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const location = useLocation();
    const navigate = useNavigate();

    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];

    const activeTab = useAgentStore((state) => state.activeTab);
    const url = useAgentStore((state) => state.url);
    const token = useAgentStore((state) => state.token);
    const enabled = useAgentStore((state) => state.enabled);
    const connected = useAgentStore((state) => state.connected);
    const activity = useAgentStore((state) => state.activity);
    const connectError = useAgentStore((state) => state.connectError);
    const eventLogs = useAgentStore((state) => state.eventLogs);
    const setAgentState = useAgentStore((state) => state.setAgentState);
    const closePanel = useAgentStore((state) => state.closePanel);

    const canvasContext = useAgentStore((state) => state.canvasContext);
    const canUndo = Boolean(canvasContext?.canUndo);

    const [clientReady, setClientReady] = useState(false);
    const clientIdRef = useRef(readAgentClientId());
    const connectedRef = useRef(false);
    const canvasContextRef = useRef<AgentCanvasContext | null>(canvasContext);
    const executedToolCallsRef = useRef(new Set<string>());

    const endpoint = (url || DEFAULT_AGENT_URL).trim().replace(/\/$/, "");

    useEffect(() => {
        canvasContextRef.current = canvasContext;
    }, [canvasContext]);

    // 初始化客户端 ID 与自动发现配置
    useEffect(() => {
        let disposed = false;
        void acquireAgentClientId().then((id) => {
            if (!disposed) {
                clientIdRef.current = id;
                setClientReady(true);
            }
        });
        return () => {
            disposed = true;
        };
    }, []);

    // 记录操作事件日志
    const addEventLog = useCallback(
        (title: string, text: unknown, raw?: unknown) => {
            const entry: AgentEventLog = {
                id: randomId(),
                time: dayjs().format("HH:mm:ss"),
                title,
                text: formatLogContent(text),
                raw,
            };
            setAgentState({ eventLogs: [entry, ...useAgentStore.getState().eventLogs].slice(0, 300) });
        },
        [setAgentState],
    );

    const clearEventLogs = useCallback(() => {
        setAgentState({ eventLogs: [] });
    }, [setAgentState]);

    // 订阅画布变更，向 MCP Server 汇报当前画布状态 (供 canvas://current/state 零轮次直取)
    useEffect(() => {
        let timer: number | undefined;
        const unsubscribe = useAgentStore.subscribe((state) => {
            if (state.canvasContext === canvasContextRef.current) return;
            canvasContextRef.current = state.canvasContext;
            if (!useAgentStore.getState().connected) return;
            clearTimeout(timer);
            timer = window.setTimeout(() => {
                void postState(endpoint, token, clientIdRef.current, canvasContextRef.current?.snapshot || null);
            }, 300);
        });
        return () => {
            unsubscribe();
            clearTimeout(timer);
        };
    }, [endpoint, token]);

    // 执行外部 Agent 发起的工具调用
    const runToolCall = useCallback(
        async (targetEndpoint: string, currentToken: string, payload: AgentPendingToolCall) => {
            const startTime = Date.now();
            const clientId = clientIdRef.current;
            const toolTitle = toolName(payload.name);

            if (isSiteTool(payload.name)) {
                try {
                    addEventLog(toolTitle, payload, payload);
                    const result = await runSiteTool(payload.name, payload.input || {}, navigate, { canvasSnapshot: canvasContextRef.current?.snapshot || null });
                    const durationMs = Date.now() - startTime;
                    await postToolResult(targetEndpoint, currentToken, clientId, { requestId: payload.requestId, result });
                    addEventLog(`${toolTitle} 完成 (${durationMs}ms)`, result, { ...payload, result, durationMs });
                } catch (error) {
                    const durationMs = Date.now() - startTime;
                    const errorMsg = error instanceof Error ? error.message : rt("toolExecutionFailed");
                    await postToolResult(targetEndpoint, currentToken, clientId, { requestId: payload.requestId, error: errorMsg });
                    addEventLog(`${toolTitle} 失败 (${durationMs}ms)`, { error: errorMsg }, { ...payload, error: errorMsg, durationMs });
                }
                return;
            }

            try {
                const input: { ops?: CanvasAgentOp[]; path?: string } = payload.input || {};
                addEventLog(toolTitle, payload, payload);
                let result: unknown;
                const appliedOps = input.ops || [];

                if (payload.name === "site_navigate") {
                    const path = input.path || "/";
                    navigate(path);
                    result = { ok: true, path };
                } else if (payload.name === "canvas_apply_ops") {
                    const context = canvasContextRef.current;
                    if (!context) throw new Error(rt("openCanvasFirst"));
                    result = context.applyOps(appliedOps);
                    void postState(targetEndpoint, currentToken, clientId, result as CanvasAgentSnapshot);
                } else {
                    const snapshot = canvasContextRef.current?.snapshot;
                    if (!snapshot) throw new Error(rt("openCanvasFirst"));
                    result = snapshot;
                }

                const durationMs = Date.now() - startTime;
                await postToolResult(targetEndpoint, currentToken, clientId, { requestId: payload.requestId, result });
                addEventLog(`${toolTitle} 完成 (${durationMs}ms)`, result, { ...payload, result, durationMs });
            } catch (error) {
                const durationMs = Date.now() - startTime;
                const errorMsg = error instanceof Error ? error.message : rt("canvasOperationFailed");
                await postToolResult(targetEndpoint, currentToken, clientId, { requestId: payload.requestId, error: errorMsg });
                addEventLog(`${toolTitle} 失败 (${durationMs}ms)`, { error: errorMsg }, { ...payload, error: errorMsg, durationMs });
            }
        },
        [addEventLog, navigate],
    );

    const handleToolCall = useCallback(
        async (targetEndpoint: string, currentToken: string, payload: AgentPendingToolCall) => {
            if (executedToolCallsRef.current.has(payload.requestId)) return;
            executedToolCallsRef.current.add(payload.requestId);
            if (executedToolCallsRef.current.size > 200) {
                const oldest = executedToolCallsRef.current.values().next().value;
                if (oldest) executedToolCallsRef.current.delete(oldest);
            }
            await runToolCall(targetEndpoint, currentToken, payload);
        },
        [runToolCall],
    );

    // 撤销外部 Agent 最近的操作
    const handleUndoAgentOps = useCallback(() => {
        const context = useAgentStore.getState().canvasContext;
        if (!context?.canUndo) return;
        const result = context.undoOps();
        if (result) {
            void postState(endpoint, token, clientIdRef.current, result);
            message.success("已撤销外部 Agent 最近的画布操作");
            addEventLog("撤销外部 Agent 画布操作", result, result);
        }
    }, [addEventLog, endpoint, message, token]);

    // 与本地 canvas-mcp 建立长连接 (WebSocket 优先，SSE 降级)
    useEffect(() => {
        if (!clientReady || !enabled || !token.trim()) return;
        localStorage.setItem("canvas-agent-url", endpoint);
        localStorage.setItem("canvas-agent-token", token);
        const clientId = clientIdRef.current;
        let disposed = false;

        const isCurrentConnection = () => !disposed && clientIdRef.current === clientId;

        const source = new EventSource(`${endpoint}/events?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}`);

        source.addEventListener("hello", (event) => {
            if (!isCurrentConnection()) return;
            const hello = parseEventData<AgentHelloEvent>(event);
            if (hello?.protocolVersion !== AGENT_PROTOCOL_VERSION) {
                const text = rt("agentOutdated");
                source.close();
                connectedRef.current = false;
                setAgentState({ enabled: false, connected: false, activity: rt("restartRequired"), connectError: text });
                addEventLog(rt("versionMismatch"), text, hello);
                if (!headless) message.error(text);
                return;
            }
            connectedRef.current = true;
            setAgentState({
                connected: true,
                activity: rt("connected"),
                connectError: "",
            });
            if (!headless) message.success("已成功连接本地 Canvas MCP 网关");

            // 建立全双工 WebSocket 长连接
            connectCanvasBridge(endpoint, token, clientId, (toolCall) => {
                if (!isCurrentConnection()) return;
                void handleToolCall(endpoint, token, toolCall);
            });

            // 立即同步一次画布状态
            void postState(endpoint, token, clientId, canvasContextRef.current?.snapshot || null);
            if (document.visibilityState === "visible" && document.hasFocus()) {
                void activateAgentClient(endpoint, token, clientId);
            }
        });

        source.addEventListener("tool_call", (event) => {
            if (!isCurrentConnection()) return;
            const data = parseEventData<AgentPendingToolCall>(event);
            if (data) void handleToolCall(endpoint, token, data);
        });

        source.onerror = () => {
            if (!isCurrentConnection()) return;
            connectedRef.current = false;
            setAgentState({ connected: false, activity: rt("disconnected") });
        };

        return () => {
            disposed = true;
            connectedRef.current = false;
            source.close();
            disconnectCanvasBridge();
            setAgentState({ connected: false, activity: rt("disconnected") });
        };
    }, [addEventLog, clientReady, enabled, endpoint, handleToolCall, headless, message, setAgentState, token]);

    // 页面可见性聚焦时激活当前客户端
    useEffect(() => {
        const handleFocus = () => {
            if (useAgentStore.getState().connected) {
                void activateAgentClient(endpoint, token, clientIdRef.current);
            }
        };
        window.addEventListener("focus", handleFocus);
        return () => window.removeEventListener("focus", handleFocus);
    }, [endpoint, token]);

    // 初始化时自动发现配置与连接
    useEffect(() => {
        if (!clientReady) return;
        const bootstrap = readAgentUrlBootstrap(location.hash);
        const search = new URLSearchParams(location.search);
        const urlEndpoint = search.get("agentUrl") || "";
        const urlToken = search.get("agentToken") || bootstrap?.token || "";

        void discoverAgentConfig(endpoint || DEFAULT_AGENT_URL).then((discovered) => {
            const nextEndpoint = (urlEndpoint || discovered?.url || endpoint || DEFAULT_AGENT_URL).trim().replace(/\/$/, "");
            const nextToken = (urlToken || token.trim() || discovered?.token || "").trim();

            if (nextEndpoint && nextToken) {
                setAgentState({ url: nextEndpoint, token: nextToken });
                if (autoConnect || bootstrap || discovered?.token) {
                    useAgentStore.getState().connectAgent({ silent: true });
                }
            }
        });
    }, [autoConnect, clientReady, endpoint, location.hash, location.search, setAgentState, token]);

    const toggleAgentConnection = useCallback(() => {
        if (enabled) {
            useAgentStore.getState().disconnectAgent();
        } else {
            useAgentStore.getState().connectAgent();
        }
    }, [enabled]);

    const connectionStatus = connectError ? t("agent.status.failed") : connected ? t("agent.status.connected") : enabled ? t("agent.status.connecting") : t("agent.status.disconnected");
    const connectionStatusColor = connectError ? "#dc2626" : connected ? "#16a34a" : enabled ? "#d97706" : theme.node.muted;

    if (headless) return null;

    return (
        <div className="flex h-full flex-col overflow-hidden" style={{ background: theme.node.panel, color: theme.node.text }}>
            <AgentPanelTabs
                value={activeTab === "log" ? "log" : "setup"}
                theme={theme}
                leading={
                    <div className="flex items-center gap-1.5 pl-1">
                        <span className="grid size-7 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            <Bot className="size-4" />
                        </span>
                        <span className="text-sm font-semibold leading-5">Canvas MCP</span>
                        <Tooltip title={`网关状态: ${connectionStatus}`} placement="bottom">
                            <Button
                                size="small"
                                type="text"
                                className="!h-6 !px-1.5 text-xs font-normal"
                                icon={<PlugZap className="size-3" style={{ color: connectionStatusColor }} />}
                                onClick={() => setAgentState({ activeTab: "setup" })}
                            >
                                <span style={{ color: connectionStatusColor }}>{connectionStatus}</span>
                            </Button>
                        </Tooltip>
                    </div>
                }
                items={[
                    { value: "setup", label: "接入指南", icon: <Cpu className="size-3.5" /> },
                    { value: "log", label: "调用日志", icon: <Terminal className="size-3.5" />, count: eventLogs.length },
                ]}
                onChange={(nextTab) => setAgentState({ activeTab: nextTab })}
                right={
                    <Tooltip title={t("agent.panel.collapse")}>
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" aria-label={t("agent.panel.collapseLabel")} style={{ color: theme.node.muted }} icon={<PanelRightClose className="size-4" />} onClick={closePanel} />
                    </Tooltip>
                }
            />

            {/* 外部 Agent 批量修改画布时的撤销保护条 */}
            {canUndo ? (
                <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs transition-colors bg-amber-500/10 text-amber-900 dark:text-amber-200" style={{ borderColor: theme.node.stroke }}>
                    <div className="flex items-center gap-1.5 min-w-0">
                        <Undo2 className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="truncate font-medium">外部 Agent 已更新画布</span>
                    </div>
                    <Button size="small" type="text" className="!h-6 !px-2 text-xs font-medium text-amber-700 dark:text-amber-300 hover:!bg-amber-500/20" onClick={handleUndoAgentOps}>
                        撤销修改
                    </Button>
                </div>
            ) : null}

            {activeTab === "log" ? (
                <AgentLogView
                    logs={eventLogs}
                    theme={theme}
                    context={{
                        endpoint,
                        connected,
                        enabled,
                        activity,
                        waiting: false,
                        sending: false,
                        messages: 0,
                    }}
                    onClear={clearEventLogs}
                    onCopied={(text) => message.success(text)}
                    onCopyBlocked={(text) => message.warning(text)}
                />
            ) : (
                <AgentConnectView
                    theme={theme}
                    url={url}
                    token={token}
                    enabled={enabled}
                    connected={connected}
                    activity={activity}
                    connectError={connectError}
                    onUrlChange={(nextUrl) => setAgentState({ url: nextUrl, connectError: "" })}
                    onTokenChange={(nextToken) => setAgentState({ token: nextToken, connectError: "" })}
                    onToggleEnabled={toggleAgentConnection}
                />
            )}
        </div>
    );
}

function readAgentClientId() {
    if (typeof window === "undefined") return "";
    return localStorage.getItem("canvas-agent-client-id") || "";
}

function saveAgentClientId(clientId: string) {
    if (typeof window === "undefined" || !clientId) return;
    localStorage.setItem("canvas-agent-client-id", clientId);
}

async function acquireAgentClientId() {
    const existing = readAgentClientId();
    if (existing) return existing;
    const generated = randomId();
    saveAgentClientId(generated);
    return generated;
}
