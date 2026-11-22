import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import { message } from "antd";

import i18n from "@/i18n";
import { applyCanvasAgentOps, type CanvasAgentOp, type CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import { isSiteTool, runSiteTool } from "@/lib/agent/agent-site-tools";
import { connectCanvasBridge, disconnectCanvasBridge, discoverAgentConfig, postState, postToolResult, type BridgeToolCall } from "@/services/api/canvas-mcp";
import { useMcpStore } from "@/stores/use-mcp-store";
import type { CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import type { CanvasConnection, CanvasNodeData, ContextMenuState, ViewportTransform } from "@/types/canvas";

type GenerateNodeRef = RefObject<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<void>) | null>;

export type McpBridgeParams = {
    projectId: string;
    title: string | undefined;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: Set<string>;
    viewport: ViewportTransform;
    nodesRef: RefObject<CanvasNodeData[]>;
    connectionsRef: RefObject<CanvasConnection[]>;
    selectedNodeIdsRef: RefObject<Set<string>>;
    viewportRef: RefObject<ViewportTransform>;
    historyPausedRef?: RefObject<boolean>;
    generateNodeRef: GenerateNodeRef;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    setViewport: Dispatch<SetStateAction<ViewportTransform>>;
    setContextMenu: Dispatch<SetStateAction<ContextMenuState | null>>;
};

const DEFAULT_MCP_ENDPOINT = "http://127.0.0.1:17371";

/**
 * Canvas MCP 协议桥接器：
 * 1. 负责与本地 Canvas MCP Server 建立全双工 WebSocket 长连接；
 * 2. 同步画布快照供外部 Agent（OMP / Claude Code CLI）只读消费；
 * 3. 接收并原子执行外部 Agent 工具调用（canvas_apply_ops、site_tools 等）；
 * 4. 外部批量写入时自动保留前置快照，提供 Undo 撤销条保护与状态回刷。
 */
export function useMcpBridge(params: McpBridgeParams) {
    const { projectId, title, nodes, connections, selectedNodeIds, viewport, nodesRef, connectionsRef, selectedNodeIdsRef, viewportRef, generateNodeRef, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, setViewport, setContextMenu } =
        params;

    const navigate = useNavigate();
    const setMcpCanvasContext = useMcpStore((state) => state.setCanvasContext);
    const setMcpState = useMcpStore((state) => state.setMcpState);
    const [agentUndoSnapshot, setAgentUndoSnapshot] = useState<CanvasAgentSnapshot | null>(null);
    const projectTitle = title || i18n.t("canvas.project.untitled", "Untitled");

    const clientIdRef = useRef<string>(typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `canvas-${Date.now()}`);
    const connectionRef = useRef<{ endpoint: string; token: string }>({ endpoint: DEFAULT_MCP_ENDPOINT, token: "" });
    const executedToolCallsRef = useRef<Set<string>>(new Set());

    // 组装当前最新画布快照
    const agentSnapshot = useMemo<CanvasAgentSnapshot>(
        () => ({
            projectId,
            title: projectTitle,
            nodes,
            connections,
            selectedNodeIds: Array.from(selectedNodeIds),
            viewport,
        }),
        [connections, projectTitle, nodes, projectId, selectedNodeIds, viewport],
    );

    const snapshotRef = useRef(agentSnapshot);
    snapshotRef.current = agentSnapshot;

    // 原子执行外部 Agent 提交的批量画布操作
    const applyAgentOps = useCallback(
        (ops?: CanvasAgentOp[]) => {
            const safeOps = Array.isArray(ops) ? ops.filter((op) => op?.type) : [];
            const currentNodes = nodesRef.current || [];
            const currentConnections = connectionsRef.current || [];
            const currentSelected = selectedNodeIdsRef.current ? Array.from(selectedNodeIdsRef.current) : [];
            const currentViewport = viewportRef.current || { x: 0, y: 0, k: 1 };

            const before: CanvasAgentSnapshot = {
                projectId,
                title: projectTitle,
                nodes: currentNodes,
                connections: currentConnections,
                selectedNodeIds: currentSelected,
                viewport: currentViewport,
            };

            const generationOps = safeOps.filter((op): op is Extract<CanvasAgentOp, { type: "run_generation" }> => op.type === "run_generation" && Boolean(op.nodeId));

            const next = applyCanvasAgentOps(
                before,
                safeOps.filter((op) => op.type !== "run_generation"),
            );

            if (nodesRef.current) nodesRef.current = next.nodes;
            if (connectionsRef.current) connectionsRef.current = next.connections;
            if (selectedNodeIdsRef.current) selectedNodeIdsRef.current = new Set(next.selectedNodeIds);
            if (viewportRef.current) viewportRef.current = next.viewport;

            setAgentUndoSnapshot(before);
            setNodes(next.nodes);
            setConnections(next.connections);
            setSelectedNodeIds(new Set(next.selectedNodeIds));
            setSelectedConnectionId(null);
            setViewport(next.viewport);
            setContextMenu(null);

            if (generationOps.length) {
                queueMicrotask(() =>
                    generationOps.forEach((op) => {
                        const target = nodesRef.current?.find((node) => node.id === op.nodeId);
                        const prompt = op.prompt?.trim() ? op.prompt : (target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                        void generateNodeRef.current?.(op.nodeId, op.mode || target?.metadata?.generationMode || "image", prompt);
                    }),
                );
            }

            const appliedOps = [...(next.appliedOps || [])];
            generationOps.forEach((op) => {
                const origIndex = safeOps.indexOf(op);
                appliedOps.push({
                    index: origIndex >= 0 ? origIndex : appliedOps.length,
                    type: "run_generation",
                    success: true,
                    id: op.nodeId,
                });
            });
            appliedOps.sort((a, b) => a.index - b.index);
            const updatedSnapshot = { ...next, projectId, title: projectTitle, appliedOps };
            // 即时上报最新状态给 MCP 网关
            if (connectionRef.current.token) {
                void postState(connectionRef.current.endpoint, connectionRef.current.token, clientIdRef.current, updatedSnapshot);
            }
            return updatedSnapshot;
        },
        [connectionsRef, generateNodeRef, nodesRef, projectId, projectTitle, selectedNodeIdsRef, setConnections, setContextMenu, setNodes, setSelectedConnectionId, setSelectedNodeIds, setViewport, viewportRef],
    );

    // 撤销外部 Agent 最近一次批量写入
    const undoAgentOps = useCallback(() => {
        if (!agentUndoSnapshot) return null;
        if (nodesRef.current) nodesRef.current = agentUndoSnapshot.nodes;
        if (connectionsRef.current) connectionsRef.current = agentUndoSnapshot.connections;
        if (selectedNodeIdsRef.current) selectedNodeIdsRef.current = new Set(agentUndoSnapshot.selectedNodeIds);
        if (viewportRef.current) viewportRef.current = agentUndoSnapshot.viewport;

        setNodes(agentUndoSnapshot.nodes);
        setConnections(agentUndoSnapshot.connections);
        setSelectedNodeIds(new Set(agentUndoSnapshot.selectedNodeIds));
        setSelectedConnectionId(null);
        setViewport(agentUndoSnapshot.viewport);
        setContextMenu(null);
        setAgentUndoSnapshot(null);

        const restored = { ...agentUndoSnapshot, projectId, title: projectTitle };
        if (connectionRef.current.token) {
            void postState(connectionRef.current.endpoint, connectionRef.current.token, clientIdRef.current, restored);
        }
        return restored;
    }, [agentUndoSnapshot, connectionsRef, nodesRef, projectId, projectTitle, selectedNodeIdsRef, setConnections, setContextMenu, setNodes, setSelectedConnectionId, setSelectedNodeIds, setViewport, viewportRef]);

    // 挂载画布上下文到 useMcpStore
    useEffect(() => {
        setMcpCanvasContext({
            snapshot: agentSnapshot,
            applyOps: applyAgentOps,
            undoOps: undoAgentOps,
            canUndo: Boolean(agentUndoSnapshot),
        });
        return () => setMcpCanvasContext(null);
    }, [agentSnapshot, applyAgentOps, agentUndoSnapshot, setMcpCanvasContext, undoAgentOps]);

    // 处理工具调用分发
    const handleToolCall = useCallback(
        async (payload: BridgeToolCall) => {
            const { requestId, name, input } = payload;
            if (executedToolCallsRef.current.has(requestId)) return;
            executedToolCallsRef.current.add(requestId);
            if (executedToolCallsRef.current.size > 200) {
                const oldest = executedToolCallsRef.current.values().next().value;
                if (oldest) executedToolCallsRef.current.delete(oldest);
            }

            const { endpoint, token } = connectionRef.current;
            const clientId = clientIdRef.current;

            try {
                if (isSiteTool(name)) {
                    const result = await runSiteTool(name, input || {}, navigate, {
                        canvasSnapshot: snapshotRef.current,
                        getCanvasSnapshot: () => snapshotRef.current,
                    });
                    await postToolResult(endpoint, token, clientId, { requestId, result });
                    return;
                }

                if (name === "site_navigate") {
                    const projectId = typeof input?.projectId === "string" ? input.projectId.trim() : "";
                    const path = projectId ? `/canvas/${projectId}` : String(input?.path || "/");
                    navigate(path);
                    await postToolResult(endpoint, token, clientId, { requestId, result: { ok: true, path, projectId: projectId || undefined } });
                    return;
                }

                if (name === "canvas_apply_ops") {
                    const ops = (input?.ops as CanvasAgentOp[]) || [];
                    const result = applyAgentOps(ops);
                    // 弹出非模态提示，告知外部 Agent 已写入，顶栏可撤销
                    message.info(i18n.t("mcp.updated"));
                    await postToolResult(endpoint, token, clientId, { requestId, result });
                    return;
                }

                // 读操作或默认状态
                await postToolResult(endpoint, token, clientId, { requestId, result: snapshotRef.current });
            } catch (error) {
                const msg = error instanceof Error ? error.message : "Tool execution failed";
                await postToolResult(endpoint, token, clientId, { requestId, error: msg });
            }
        },
        [applyAgentOps, navigate],
    );

    const handleToolCallRef = useRef(handleToolCall);
    handleToolCallRef.current = handleToolCall;

    // 与本地 MCP 网关维持 WebSocket 连接
    useEffect(() => {
        let disposed = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;

        const scheduleRetry = (delayMs: number) => {
            if (disposed || retryTimer) return;
            retryTimer = setTimeout(() => {
                retryTimer = null;
                void attemptConnect();
            }, delayMs);
        };

        const attemptConnect = async () => {
            if (disposed) return;
            const endpoint = (typeof localStorage !== "undefined" && localStorage.getItem("canvas-agent-url")) || DEFAULT_MCP_ENDPOINT;
            let token = (typeof localStorage !== "undefined" && localStorage.getItem("canvas-agent-token")) || "";
            const usedCachedToken = Boolean(token);

            // 若本地未存 token，通过 /config 自动探活并获取
            if (!token) {
                const discovered = await discoverAgentConfig(endpoint);
                if (discovered?.token) {
                    token = discovered.token;
                    if (typeof localStorage !== "undefined") localStorage.setItem("canvas-agent-token", token);
                }
            }

            if (disposed) return;
            if (!token) {
                // 暂时未能连上网关，5 秒后重试探活
                setMcpState({ connected: false, clientCount: 0 });
                scheduleRetry(5000);
                return;
            }

            connectionRef.current = { endpoint, token };
            let opened = false;

            connectCanvasBridge(endpoint, token, clientIdRef.current, {
                onConnected: () => {
                    if (disposed) return;
                    opened = true;
                    if (retryTimer) {
                        clearTimeout(retryTimer);
                        retryTimer = null;
                    }
                    setMcpState({ connected: true, clientCount: 1 });
                    void postState(endpoint, token, clientIdRef.current, snapshotRef.current);
                },
                onDisconnected: (info) => {
                    if (disposed) return;
                    setMcpState({ connected: false, clientCount: 0 });
                    // Token 被网关拒绝或首次握手即断开时清理缓存，下次重连重新拉取最新 token
                    if ((info?.code === 4401 || (!opened && usedCachedToken)) && typeof localStorage !== "undefined") {
                        localStorage.removeItem("canvas-agent-token");
                        connectionRef.current.token = "";
                    }
                    scheduleRetry(4000);
                },
                onToolCall: (call) => {
                    if (disposed) return;
                    void handleToolCallRef.current(call);
                },
            });
        };

        void attemptConnect();

        return () => {
            disposed = true;
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
            disconnectCanvasBridge();
            setMcpState({ connected: false, clientCount: 0 });
        };
    }, [setMcpState]);

    // 画布快照变动时防抖上报到 MCP 网关
    useEffect(() => {
        const { endpoint, token } = connectionRef.current;
        if (!token) return;
        const timer = setTimeout(() => {
            void postState(endpoint, token, clientIdRef.current, agentSnapshot);
        }, 250);
        return () => clearTimeout(timer);
    }, [agentSnapshot]);

    return { applyAgentOps };
}
