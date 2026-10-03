import { useCallback, useEffect, useMemo } from "react";
import { nanoid } from "nanoid";
import type { MessageInstance } from "antd/es/message/interface";

import type { CanvasConnection, CanvasNodeData, ConnectionHandle, ContextMenuState, Position, ViewportTransform } from "@/types/canvas";
import { CanvasNodeType } from "@/types/canvas";
import type { PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import type { AiConfig } from "@/stores/use-config-store";
import { getConnectionTargetAnchor, normalizeConnection } from "@/lib/canvas/canvas-node-geometry";
import { createCanvasNode } from "@/lib/canvas/canvas-node-factory";
import { getGenerationCount } from "@/lib/canvas/canvas-generation-helpers";
import { buildNodeGenerationInputs, type NodeGenerationInput } from "@/components/canvas/canvas-node-generation";
import { buildNodeMentionReferences, getGroupResourceNodes, isCanvasReferenceNode } from "@/lib/canvas/canvas-resource-references";

export type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;

export interface CanvasConnectionManagerParams {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    nodesRef: React.RefObject<CanvasNodeData[]>;
    connectionsRef: React.RefObject<CanvasConnection[]>;
    connectingParamsRef: React.RefObject<ConnectionHandle | null>;
    connectionTargetNodeIdRef: React.RefObject<string | null>;
    viewportRef: React.RefObject<ViewportTransform>;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNodeData[]>>;
    setConnections: React.Dispatch<React.SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    setSelectedConnectionId: React.Dispatch<React.SetStateAction<string | null>>;
    setConnectingParams: React.Dispatch<React.SetStateAction<ConnectionHandle | null>>;
    setConnectionTargetNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPendingConnectionCreate: React.Dispatch<React.SetStateAction<PendingConnectionCreate | null>>;
    setDialogNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState | null>>;
    setReferencePickerNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    referencePickerNodeId: string | null;
    activeNodeId?: string | null;
    nodeById: Map<string, CanvasNodeData>;
    screenToCanvas: (clientX: number, clientY: number) => Position;
    effectiveConfig: AiConfig;
    message: MessageInstance;
    t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * CanvasConnectionManager - 连线管理 Hook
 * 职责：贝塞尔连线吸附检测、连线建立与删除、连线高亮拓扑计算、引用节点追踪与键盘交互。
 */
export function useCanvasConnectionManager({
    nodes,
    connections,
    nodesRef,
    connectionsRef,
    connectingParamsRef,
    connectionTargetNodeIdRef,
    viewportRef,
    setNodes,
    setConnections,
    setSelectedNodeIds,
    setSelectedConnectionId,
    setConnectingParams,
    setConnectionTargetNodeId,
    setPendingConnectionCreate,
    setDialogNodeId,
    setContextMenu,
    setReferencePickerNodeId,
    referencePickerNodeId,
    activeNodeId,
    nodeById,
    screenToCanvas,
    effectiveConfig,
    message,
    t,
}: CanvasConnectionManagerParams) {
    // 设置连线中状态句柄
    const setConnecting = useCallback(
        (next: ConnectionHandle | null) => {
            connectingParamsRef.current = next;
            setConnectingParams(next);
            if (!next) {
                connectionTargetNodeIdRef.current = null;
                setConnectionTargetNodeId(null);
            }
        },
        [connectingParamsRef, connectionTargetNodeIdRef, setConnectingParams, setConnectionTargetNodeId],
    );

    // 连接已有两节点
    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [connectionsRef, message, nodesRef, setConnections, setContextMenu, t],
    );

    // 从连线端点新建节点并自动建立连接
    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata =
                type === CanvasNodeType.Config
                    ? { generationMode: "text" as const, model: effectiveConfig.textModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) }
                    : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [
            effectiveConfig.canvasImageCount,
            effectiveConfig.count,
            effectiveConfig.imageModel,
            effectiveConfig.model,
            effectiveConfig.size,
            effectiveConfig.textModel,
            message,
            nodesRef,
            setConnecting,
            setConnections,
            setDialogNodeId,
            setNodes,
            setPendingConnectionCreate,
            setSelectedConnectionId,
            setSelectedNodeIds,
            t,
        ],
    );

    // 取消待创建连线
    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting, setPendingConnectionCreate]);

    // 计算连线拖拽过程中的吸附目标节点
    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current].reverse().forEach((node) => {
                const anchor = getConnectionTargetAnchor(node, current);
                const dx = world.x - anchor.x;
                const dy = world.y - anchor.y;
                const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                isNearNode = true;
                if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                if (priority < bestPriority) {
                    bestNodeId = node.id;
                    bestPriority = priority;
                }
            });

            return { nodeId: bestNodeId, isNearNode };
        },
        [nodesRef, screenToCanvas, viewportRef],
    );

    // 删除单条连线
    const deleteConnection = useCallback(
        (connectionId: string) => {
            setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
            setSelectedConnectionId((current) => (current === connectionId ? null : current));
            setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
        },
        [setConnections, setContextMenu, setSelectedConnectionId],
    );

    // 断开两个节点之间的连线
    const disconnectNodeReference = useCallback(
        (fromNodeId: string, toNodeId: string) => {
            setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId));
        },
        [setConnections],
    );

    // 开启参考图选择模式
    const startNodeReferenceSelection = useCallback(
        (nodeId: string) => {
            setReferencePickerNodeId(nodeId);
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
        },
        [setDialogNodeId, setReferencePickerNodeId, setSelectedConnectionId, setSelectedNodeIds],
    );

    // 退出参考图选择模式
    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId, setDialogNodeId, setReferencePickerNodeId, setSelectedNodeIds]);

    // 连线拓扑图与输入计算
    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);

    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        nodes.forEach((node) => {
            map.set(node.id, buildNodeMentionReferences(node, nodes, connections));
        });
        return map;
    }, [connections, nodes]);

    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);

    const referenceConnectedNodeIds = useMemo(
        () =>
            new Set(
                [
                    referencePickerNodeId,
                    ...(referencePickerNodeId
                        ? connectedNodesByNodeId.get(referencePickerNodeId)?.flatMap((node) => (node.type === CanvasNodeType.Group ? [node.id, ...getGroupResourceNodes(node.id, nodes).map((child) => child.id)] : [node.id])) || []
                        : []),
                ].filter((id): id is string => Boolean(id)),
            ),
        [connectedNodesByNodeId, nodes, referencePickerNodeId],
    );

    // 选择参考图连线
    const selectNodeReference = useCallback(
        (fromNodeId: string) => {
            if (!referencePickerNodeId || referenceConnectedNodeIds.has(fromNodeId)) return;
            const source = nodesRef.current.find((node) => node.id === fromNodeId);
            if (!source || !isCanvasReferenceNode(source, nodesRef.current)) return;
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
        },
        [nodesRef, referenceConnectedNodeIds, referencePickerNodeId, setConnections],
    );

    // ESC 键退出参考图拾取模式
    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    // 计算当前焦点相关联的节点与连线高亮
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        const addNode = (nodeId: string) => {
            nodeIds.add(nodeId);
            if (nodeById.get(nodeId)?.type === CanvasNodeType.Group) {
                nodes.forEach((node) => {
                    if (node.metadata?.groupId === nodeId) nodeIds.add(node.id);
                });
            }
        };
        addNode(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            addNode(connection.fromNodeId);
            addNode(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections, nodeById, nodes]);

    return {
        setConnecting,
        connectNodes,
        createConnectedNode,
        cancelPendingConnectionCreate,
        getConnectionDropTarget,
        deleteConnection,
        disconnectNodeReference,
        startNodeReferenceSelection,
        exitNodeReferenceSelection,
        selectNodeReference,
        configInputsById,
        mentionReferencesByNodeId,
        connectedNodesByNodeId,
        referenceConnectedNodeIds,
        relatedHighlight,
    };
}
