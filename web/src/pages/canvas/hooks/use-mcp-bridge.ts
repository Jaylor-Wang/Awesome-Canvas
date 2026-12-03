import { useCallback, useEffect, useMemo, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import { message } from "antd";

import i18n from "@/i18n";
import { applyCanvasAgentOps, type CanvasAgentOp, type CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import { isSiteTool, runSiteTool } from "@/lib/agent/agent-site-tools";
import type { CanvasGenerationTask } from "@/lib/canvas/canvas-generation-runs";
import { activateAgentClient, connectCanvasBridge, disconnectCanvasBridge, discoverAgentConfig, postState, postToolResult, type BridgeToolCall } from "@/services/api/canvas-mcp";
import { getDefaultGatewayEndpoint, getGatewayEndpoint, subscribeGatewayEndpointChange } from "@/services/gateway-endpoint";
import { useMcpStore } from "@/stores/use-mcp-store";
import type { CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import type { CanvasConnection, CanvasNodeData, ContextMenuState, ViewportTransform } from "@/types/canvas";

type GenerateNode = (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, queued: boolean) => Promise<boolean>;
type GenerationOp = Extract<CanvasAgentOp, { type: "run_generation" }>;
const CANVAS_NOT_READY = "[NO_CANVAS] Canvas project is still loading";

export type McpBridgeParams = {
    projectId: string;
    projectLoaded: boolean;
    title: string | undefined;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: Set<string>;
    viewport: ViewportTransform;
    nodesRef: RefObject<CanvasNodeData[]>;
    connectionsRef: RefObject<CanvasConnection[]>;
    selectedNodeIdsRef: RefObject<Set<string>>;
    viewportRef: RefObject<ViewportTransform>;
    generateNode: GenerateNode;
    getGenerationTask: (nodeId: string) => CanvasGenerationTask | undefined;
    removeGenerationNodes: (ids: Iterable<string>) => void;
    commitHistoryChange?: (before: { nodes: CanvasNodeData[]; connections: CanvasConnection[]; viewport?: ViewportTransform }, after: { nodes: CanvasNodeData[]; connections: CanvasConnection[]; viewport?: ViewportTransform }) => void;
    undoCanvas?: () => void;
    canUndo?: boolean;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    setViewport: Dispatch<SetStateAction<ViewportTransform>>;
    setContextMenu: Dispatch<SetStateAction<ContextMenuState | null>>;
};

const DEFAULT_MCP_ENDPOINT = getDefaultGatewayEndpoint();

/**
 * Canvas MCP 协议桥接器：
 * 1. 负责与本地 Canvas MCP Server 建立全双工 WebSocket 长连接；
 * 2. 同步画布快照供外部 Agent（OMP / Antigravity）只读消费；
 * 3. 接收并原子执行外部 Agent 工具调用（canvas_apply_ops、site_tools 等）；
 * 4. 外部批量写入直接并入主画布历史栈（useCanvasHistory），与顶栏 Undo / Ctrl+Z 保持唯一撤销路径。
 */
export function useMcpBridge(params: McpBridgeParams) {
    const {
        projectId,
        projectLoaded,
        title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNode,
        getGenerationTask,
        removeGenerationNodes,
        commitHistoryChange,
        undoCanvas,
        canUndo = false,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    } = params;

    const navigate = useNavigate();
    const setMcpCanvasContext = useMcpStore((state) => state.setCanvasContext);
    const setMcpState = useMcpStore((state) => state.setMcpState);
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
            if (!projectLoaded) throw new Error(CANVAS_NOT_READY);
            const canvasOps: Array<{ index: number; op: CanvasAgentOp }> = [];
            const generationOps: Array<{ index: number; op: GenerationOp }> = [];
            (Array.isArray(ops) ? ops : []).forEach((op, index) => {
                if (!op?.type) return;
                if (op.type === "run_generation") generationOps.push({ index, op });
                else canvasOps.push({ index, op });
            });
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

            const next = applyCanvasAgentOps(
                before,
                canvasOps.map(({ op }) => op),
            );

            if (nodesRef.current) nodesRef.current = next.nodes;
            if (connectionsRef.current) connectionsRef.current = next.connections;
            if (selectedNodeIdsRef.current) selectedNodeIdsRef.current = new Set(next.selectedNodeIds);
            if (viewportRef.current) viewportRef.current = next.viewport;

            commitHistoryChange?.({ nodes: before.nodes, connections: before.connections, viewport: before.viewport }, { nodes: next.nodes, connections: next.connections, viewport: next.viewport });
            setNodes(next.nodes);
            if (canvasOps.some(({ op }) => op.type === "delete_node")) {
                const remaining = new Set(next.nodes.map(({ id }) => id));
                removeGenerationNodes(before.nodes.filter(({ id }) => !remaining.has(id)).map(({ id }) => id));
            }
            setConnections(next.connections);
            setSelectedNodeIds(new Set(next.selectedNodeIds));
            setSelectedConnectionId(null);
            setViewport(next.viewport);
            setContextMenu(null);

            const appliedOps = next.appliedOps.map((result) => ({ ...result, index: canvasOps[result.index]!.index }));
            for (const { op, index } of generationOps) {
                const target = next.nodes.find((node) => node.id === op.nodeId);
                const receipt = { index, type: op.type, id: op.nodeId };
                if (!target) {
                    appliedOps.push({ ...receipt, success: false, error: "Node not found" });
                    continue;
                }
                const prompt = op.prompt?.trim() ? op.prompt : (target.metadata?.composerContent ?? target.metadata?.prompt ?? "");
                const mode = op.mode || target.metadata?.generationMode || "image";
                void generateNode(op.nodeId, mode, prompt, true);
                appliedOps.push({ ...receipt, success: true, status: "queued" });
            }
            appliedOps.sort((a, b) => a.index - b.index);
            const updatedSnapshot = { ...next, projectId, title: projectTitle, appliedOps };
            // 即时上报最新状态给 MCP 网关
            if (connectionRef.current.token) {
                void postState(connectionRef.current.endpoint, connectionRef.current.token, clientIdRef.current, updatedSnapshot);
            }
            return updatedSnapshot;
        },
        [
            commitHistoryChange,
            connectionsRef,
            generateNode,
            nodesRef,
            projectId,
            projectLoaded,
            projectTitle,
            removeGenerationNodes,
            selectedNodeIdsRef,
            setConnections,
            setContextMenu,
            setNodes,
            setSelectedConnectionId,
            setSelectedNodeIds,
            setViewport,
            viewportRef,
        ],
    );

    const syncSnapshotNow = useCallback(
        (override?: Partial<Pick<CanvasAgentSnapshot, "nodes" | "connections" | "selectedNodeIds" | "viewport">>) => {
            const snapshot: CanvasAgentSnapshot = {
                projectId,
                title: projectTitle,
                nodes: override?.nodes ?? nodesRef.current ?? [],
                connections: override?.connections ?? connectionsRef.current ?? [],
                selectedNodeIds: override?.selectedNodeIds ?? (selectedNodeIdsRef.current ? Array.from(selectedNodeIdsRef.current) : []),
                viewport: override?.viewport ?? viewportRef.current ?? { x: 0, y: 0, k: 1 },
            };
            if (projectLoaded && connectionRef.current.token) {
                void postState(connectionRef.current.endpoint, connectionRef.current.token, clientIdRef.current, snapshot);
            }
            return snapshot;
        },
        [connectionsRef, nodesRef, projectId, projectLoaded, projectTitle, selectedNodeIdsRef, viewportRef],
    );

    // 委托主历史栈执行撤销，确保外部触发与顶栏 Undo / Ctrl+Z 走同一套历史记录
    const undoAgentOps = useCallback(() => {
        if (!canUndo || !undoCanvas) return null;
        undoCanvas();
        return {
            projectId,
            title: projectTitle,
            nodes: nodesRef.current ?? [],
            connections: connectionsRef.current ?? [],
            selectedNodeIds: [],
            viewport: viewportRef.current ?? { x: 0, y: 0, k: 1 },
        };
    }, [canUndo, connectionsRef, nodesRef, projectId, projectTitle, undoCanvas, viewportRef]);

    // 挂载画布上下文到 useMcpStore
    useEffect(() => {
        if (!projectLoaded) return;
        setMcpCanvasContext({
            snapshot: agentSnapshot,
            applyOps: applyAgentOps,
            undoOps: undoAgentOps,
            canUndo,
        });
        return () => setMcpCanvasContext(null);
    }, [agentSnapshot, applyAgentOps, canUndo, projectLoaded, setMcpCanvasContext, undoAgentOps]);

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
                if (!projectLoaded) throw new Error(CANVAS_NOT_READY);
                if (isSiteTool(name)) {
                    const result = await runSiteTool(name, input || {}, navigate, {
                        getCanvasSnapshot: () => ({ ...snapshotRef.current, nodes: nodesRef.current }),
                        getGenerationTask,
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
        [applyAgentOps, getGenerationTask, navigate, nodesRef, projectLoaded],
    );

    const handleToolCallRef = useRef(handleToolCall);
    handleToolCallRef.current = handleToolCall;

    // 与本地 MCP 网关维持 WebSocket 连接
    useEffect(() => {
        if (!projectLoaded) return;
        let disposed = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let connected = false;
        const activateFocusedCanvas = () => {
            if (disposed || !connected || document.visibilityState === "hidden" || !document.hasFocus()) return;
            const { endpoint, token } = connectionRef.current;
            void activateAgentClient(endpoint, token, clientIdRef.current);
        };
        window.addEventListener("focus", activateFocusedCanvas);
        document.addEventListener("visibilitychange", activateFocusedCanvas);

        const scheduleRetry = (delayMs: number) => {
            if (disposed || retryTimer) return;
            retryTimer = setTimeout(() => {
                retryTimer = null;
                void attemptConnect();
            }, delayMs);
        };

        const attemptConnect = async () => {
            if (disposed) return;
            const endpoint = getGatewayEndpoint();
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
                    connected = true;
                    if (retryTimer) {
                        clearTimeout(retryTimer);
                        retryTimer = null;
                    }
                    setMcpState({ connected: true, clientCount: 1 });
                    void postState(endpoint, token, clientIdRef.current, snapshotRef.current);
                    activateFocusedCanvas();
                },
                onDisconnected: (info) => {
                    if (disposed) return;
                    connected = false;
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
        const unsubscribeEndpoint = subscribeGatewayEndpointChange(() => {
            if (disposed) return;
            disconnectCanvasBridge();
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
            void attemptConnect();
        });

        return () => {
            disposed = true;
            unsubscribeEndpoint();
            window.removeEventListener("focus", activateFocusedCanvas);
            document.removeEventListener("visibilitychange", activateFocusedCanvas);
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
            disconnectCanvasBridge();
            connectionRef.current = { endpoint: DEFAULT_MCP_ENDPOINT, token: "" };
            setMcpState({ connected: false, clientCount: 0 });
        };
    }, [projectLoaded, setMcpState]);

    // 画布快照变动时防抖上报到 MCP 网关
    useEffect(() => {
        const { endpoint, token } = connectionRef.current;
        if (!projectLoaded || !token) return;
        const timer = setTimeout(() => {
            void postState(endpoint, token, clientIdRef.current, agentSnapshot);
        }, 250);
        return () => clearTimeout(timer);
    }, [agentSnapshot, projectLoaded]);

    return { applyAgentOps, syncSnapshotNow };
}
