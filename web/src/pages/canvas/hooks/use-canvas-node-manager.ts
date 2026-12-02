import { useCallback, useRef } from "react";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";
import type { MessageInstance } from "antd/es/message/interface";

import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, CanvasNodeTypeId, ContextMenuState, Position, SelectionBox } from "@/types/canvas";
import { CanvasNodeType } from "@/types/canvas";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import type { Asset } from "@/stores/use-asset-store";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { createCanvasNode, applyNodeConfigPatch, imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType } from "@/lib/canvas/node-registry";
import { collectGroupMemberNodes, getGroupWrapRect, applyGroupSelection, applyUngroupSelection } from "@/lib/canvas/canvas-node-geometry";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { captureVideoFrame, type VideoFramePosition } from "@/lib/canvas/canvas-video-frame";
import type { CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import type { CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import type { CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { getDataUrlByteSize } from "@/lib/image-utils";
import { uploadImage } from "@/services/image-storage";
import { audioExtension, imageExtension, getGenerationCount } from "@/lib/canvas/canvas-generation-helpers";
const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
const NODE_STATUS_SUCCESS = "success" as const;

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

export interface CanvasNodeManagerParams {
    projectId: string;
    nodesRef: React.RefObject<CanvasNodeData[]>;
    connectionsRef: React.RefObject<CanvasConnection[]>;
    selectedNodeIdsRef: React.RefObject<Set<string>>;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNodeData[]>>;
    setConnections: React.Dispatch<React.SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    setSelectedConnectionId: React.Dispatch<React.SetStateAction<string | null>>;
    setToolbarNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setDialogNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setHoveredNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setInfoNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setCropNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setMaskEditNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setSplitNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setUpscaleNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setAngleNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPreviewNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    removeGenerationNodes: (ids: Iterable<string>) => void;
    setReferencePickerNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setExpandedBatchNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState | null>>;
    setSelectionBox: (box: SelectionBox | null) => void;
    setClearConfirmOpen: (open: boolean) => void;
    cancelPendingConnectionCreate: () => void;
    getCanvasCenter: () => Position;
    cleanupCanvasFiles: (params: { projectId: string; nodes: CanvasNodeData[]; chatSessions: CanvasAssistantSession[] }) => void;
    chatSessions: CanvasAssistantSession[];
    effectiveConfig: AiConfig;
    containerRef: React.RefObject<HTMLDivElement | null>;
    addAsset: (asset: Omit<Asset, "id" | "createdAt" | "updatedAt">) => string;
    message: MessageInstance;
    t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * CanvasNodeManager - 节点管理 Hook
 * 职责：节点基础 CRUD、复制粘贴、分组解组、媒体微调（切图/分宫格/超分）与批次操作。
 */
export function useCanvasNodeManager({
    projectId,
    nodesRef,
    connectionsRef,
    selectedNodeIdsRef,
    setNodes,
    setConnections,
    setSelectedNodeIds,
    setSelectedConnectionId,
    setToolbarNodeId,
    setDialogNodeId,
    setHoveredNodeId,
    setInfoNodeId,
    setCropNodeId,
    setMaskEditNodeId,
    setSplitNodeId,
    setUpscaleNodeId,
    setAngleNodeId,
    setPreviewNodeId,
    removeGenerationNodes,
    setReferencePickerNodeId,
    setExpandedBatchNodeIds,
    setContextMenu,
    setSelectionBox,
    setClearConfirmOpen,
    cancelPendingConnectionCreate,
    getCanvasCenter,
    cleanupCanvasFiles,
    chatSessions,
    effectiveConfig,
    containerRef,
    addAsset,
    message,
    t,
}: CanvasNodeManagerParams) {
    const clipboardRef = useRef<CanvasClipboard | null>(null);

    // 新建原子节点或插件节点
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          generationMode: "text" as const,
                          model: effectiveConfig.textModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            const wantsPanel = !definition?.hidePanel && isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.model, effectiveConfig.size, effectiveConfig.textModel, getCanvasCenter, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds],
    );

    // 批量删除节点及关联连线
    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            removeGenerationNodes(allIds);
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setExpandedBatchNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [
            chatSessions,
            cleanupCanvasFiles,
            nodesRef,
            projectId,
            setAngleNodeId,
            setConnections,
            setContextMenu,
            setCropNodeId,
            setDialogNodeId,
            setExpandedBatchNodeIds,
            setHoveredNodeId,
            setInfoNodeId,
            setMaskEditNodeId,
            setNodes,
            setPreviewNodeId,
            setReferencePickerNodeId,
            removeGenerationNodes,
            setSelectedConnectionId,
            setSelectedNodeIds,
            setToolbarNodeId,
        ],
    );

    // 将选中节点成组
    const groupSelection = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        const members = collectGroupMemberNodes(selectedIds, nodesRef.current);
        if (members.length < 2) return;
        const rect = getGroupWrapRect(members);
        const created = createCanvasNode(CanvasNodeType.Group, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
        const result = applyGroupSelection(selectedIds, nodesRef.current, connectionsRef.current, { ...created, position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height });
        if (!result) return;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds[0] || null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, [connectionsRef, nodesRef, selectedNodeIdsRef, setConnections, setContextMenu, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds, setToolbarNodeId]);

    // 解散选中节点的分组
    const ungroupSelection = useCallback(
        (ids?: Set<string>) => {
            const result = applyUngroupSelection(ids || selectedNodeIdsRef.current, nodesRef.current, connectionsRef.current);
            if (!result) return;
            setNodes(result.nodes);
            setConnections(result.connections);
            setSelectedNodeIds(new Set(result.selectedIds));
            setSelectedConnectionId(null);
            setToolbarNodeId(result.selectedIds.length === 1 ? (result.selectedIds[0] ?? null) : null);
            setDialogNodeId(null);
            setContextMenu(null);
        },
        [connectionsRef, nodesRef, selectedNodeIdsRef, setConnections, setContextMenu, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds, setToolbarNodeId],
    );

    // 取消所有画布选中状态
    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate, setContextMenu, setDialogNodeId, setHoveredNodeId, setSelectedConnectionId, setSelectedNodeIds, setSelectionBox, setToolbarNodeId]);

    // 清空画布所有节点与连接
    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        removeGenerationNodes(nodesRef.current.map(({ id }) => id));
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId, setAngleNodeId, setClearConfirmOpen, setConnections, setCropNodeId, setInfoNodeId, setMaskEditNodeId, setNodes, setPreviewNodeId, nodesRef, removeGenerationNodes]);

    // 复制单节点副本
    const duplicateNode = useCallback(
        (nodeId: string) => {
            const source = nodesRef.current.find((node) => node.id === nodeId);
            if (!source) return;

            const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const next: CanvasNodeData = {
                ...source,
                id,
                title: `${source.title} Copy`,
                position: { x: source.position.x + 36, y: source.position.y + 36 },
            };

            setNodes((prev) => [...prev, next]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            if (next.type !== CanvasNodeType.Group) setDialogNodeId(id);
        },
        [nodesRef, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds],
    );

    // 复制选中节点到内部剪贴板
    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.fromNodeId) && selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, [connectionsRef, nodesRef, selectedNodeIdsRef]);

    // 粘贴内部剪贴板节点
    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId) return node;
            return { ...node, metadata: { ...node.metadata, groupId: idMap.get(groupId) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter, setConnections, setContextMenu, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds]);

    const handleNodePromptChange = useCallback(
        (nodeId: string, prompt: string) => {
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
        },
        [setNodes],
    );

    const handleConfigNodeChange = useCallback(
        (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
        },
        [setNodes],
    );

    const toggleNodeFreeResize = useCallback(
        (nodeId: string) => {
            setNodes((prev) =>
                prev.map((node) => {
                    if (node.id !== nodeId) return node;
                    const freeResize = !node.metadata?.freeResize;
                    if (freeResize) return { ...node, metadata: { ...node.metadata, freeResize: true } };
                    const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height);
                    const height = node.width / ratio;
                    return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize: false } };
                }),
            );
        },
        [setNodes],
    );

    const toggleBatchExpanded = useCallback(
        (nodeId: string) => {
            setExpandedBatchNodeIds((current) => {
                const next = new Set(current);
                if (next.has(nodeId)) next.delete(nodeId);
                else next.add(nodeId);
                return next;
            });
        },
        [setExpandedBatchNodeIds],
    );

    const setBatchPrimary = useCallback(
        (nodeId: string, itemId: string) => {
            setNodes((prev) =>
                prev.map((node) => {
                    if (node.id !== nodeId) return node;
                    if (node.type === CanvasNodeType.Text) {
                        const text = node.metadata?.texts?.find((item) => item.id === itemId);
                        return text?.content ? { ...node, metadata: { ...node.metadata, content: text.content, primaryTextId: text.id } } : node;
                    }
                    const image = node.metadata?.images?.find((item) => item.id === itemId);
                    if (!image?.content) return node;
                    const edge = Math.max(node.width, node.height);
                    const size = node.metadata?.freeResize ? { width: node.width, height: node.height } : fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
                    return {
                        ...node,
                        position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                        ...size,
                        metadata: {
                            ...node.metadata,
                            content: image.content,
                            storageKey: image.storageKey,
                            naturalWidth: image.naturalWidth,
                            naturalHeight: image.naturalHeight,
                            bytes: image.bytes,
                            mimeType: image.mimeType,
                            primaryImageId: image.id,
                        },
                    };
                }),
            );
        },
        [setNodes],
    );

    const duplicateBatchImage = useCallback(
        (node: CanvasNodeData, imageId: string) => {
            const image = node.metadata?.images?.find((item) => item.id === imageId);
            if (!image?.content) return;
            const id = nanoid();
            const edge = Math.max(node.width, node.height);
            const size = fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
            const copy: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: node.title,
                position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
                ...size,
                metadata: {
                    content: image.content,
                    storageKey: image.storageKey,
                    naturalWidth: image.naturalWidth,
                    naturalHeight: image.naturalHeight,
                    bytes: image.bytes,
                    mimeType: image.mimeType,
                    status: NODE_STATUS_SUCCESS,
                    prompt: node.metadata?.prompt,
                    generationType: node.metadata?.generationType,
                    model: node.metadata?.model,
                    size: node.metadata?.size,
                    quality: node.metadata?.quality,
                    background: node.metadata?.background,
                    references: node.metadata?.references,
                },
            };
            setNodes((prev) => [...prev, copy]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds],
    );

    const deleteBatchImage = useCallback(
        (nodeId: string, imageId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if ((node?.metadata?.images?.length || 0) <= 2) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
            setNodes((prev) =>
                prev.map((item) => {
                    if (item.id !== nodeId) return item;
                    const images = (item.metadata?.images || []).filter((image) => image.id !== imageId);
                    return {
                        ...item,
                        metadata: {
                            ...item.metadata,
                            images,
                            count: images.length,
                            primaryImageId: item.metadata?.primaryImageId === imageId ? images[0]?.id : item.metadata?.primaryImageId,
                        },
                    };
                }),
            );
        },
        [nodesRef, setExpandedBatchNodeIds, setNodes],
    );

    const downloadNodeImage = useCallback((node: CanvasNodeData) => {
        if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
        saveAs(node.metadata.content, `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.content)}`);
    }, []);

    const downloadBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        saveAs(image.content, `canvas-image-${node.id}-${image.id}.${imageExtension(image.content)}`);
    }, []);

    const captureVideoNodeFrame = useCallback(
        async (nodeId: string, position: VideoFramePosition) => {
            setContextMenu(null);
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const video = Array.from(containerRef.current?.querySelectorAll<HTMLVideoElement>("video[data-canvas-video]") || []).find((item) => item.dataset.canvasVideo === nodeId);
            if (node?.type !== CanvasNodeType.Video || !node.metadata?.content || !video) return message.error(t("canvas.videoFrames.failed"));
            try {
                const image = await uploadImage(await captureVideoFrame(node.metadata.content, position, video.currentTime), { projectId });
                const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const x = node.position.x + node.width + 96;
                let y = node.position.y + node.height / 2 - size.height / 2;
                while (nodesRef.current.some((item) => item.id !== node.id && item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 24;
                const child: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Image,
                    title: t(`canvas.videoFrames.${position}Title`, { name: node.title || t("assets.kinds.video") }),
                    position: { x, y },
                    ...size,
                    metadata: imageMetadata(image),
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
                message.success(t("canvas.videoFrames.captured"));
            } catch {
                message.error(t("canvas.videoFrames.failed"));
            }
        },
        [containerRef, message, nodesRef, projectId, setConnections, setContextMenu, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds, t],
    );

    const saveNodeAsset = useCallback(
        (node: CanvasNodeData) => {
            try {
                if (node.type === CanvasNodeType.Text) {
                    const content = node.metadata?.content?.trim();
                    if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                    addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                    message.success(t("common.addedToAssets"));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                    addAsset({
                        kind: "video",
                        title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                        coverUrl: "",
                        tags: [],
                        source: "Canvas",
                        data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                        metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                    });
                    message.success(t("common.addedToAssets"));
                    return;
                }
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
                const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
                addAsset({
                    kind: "image",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                    coverUrl: node.metadata.content,
                    tags: [],
                    source: "Canvas",
                    data: {
                        dataUrl,
                        storageKey: node.metadata.storageKey,
                        width: node.metadata.naturalWidth || node.width,
                        height: node.metadata.naturalHeight || node.height,
                        bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                        mimeType: node.metadata.mimeType || "image/png",
                    },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success(t("common.addedToAssets"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : t("assets.storageLoadFailed"));
            }
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, setConnections, setContextMenu, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds, t],
    );

    const cropImageNode = useCallback(
        async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
            if (!node.metadata?.content) return;
            const cropped = await cropDataUrl(node.metadata.content, crop);
            const image = await uploadImage(cropped, { projectId });
            const width = Math.min(node.width, Math.max(220, image.width));
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "Cropped Image",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width,
                height: width * (image.height / image.width),
                metadata: {
                    ...imageMetadata(image),
                    prompt: node.metadata?.prompt,
                },
            };
            setNodes((prev) => [...prev, child]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            setCropNodeId(null);
        },
        [projectId, setConnections, setCropNodeId, setDialogNodeId, setNodes, setSelectedNodeIds],
    );

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl, { projectId });
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, projectId, setConnections, setDialogNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds, setSplitNodeId, t],
    );

    const upscaleImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
            if (!node.metadata?.content) return;
            setUpscaleNodeId(null);
            const upscaled = await upscaleDataUrl(node.metadata.content, params);
            const image = await uploadImage(upscaled, { projectId });
            const size = fitNodeSize(image.width, image.height);
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "Upscaled Image",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: size.width,
                height: size.height,
                metadata: {
                    ...imageMetadata(image),
                    prompt: node.metadata?.prompt,
                },
            };
            setNodes((prev) => [...prev, child]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
        },
        [projectId, setConnections, setDialogNodeId, setNodes, setSelectedNodeIds, setUpscaleNodeId],
    );

    return {
        createNode,
        deleteNodes,
        groupSelection,
        ungroupSelection,
        deselectCanvas,
        clearCanvas,
        duplicateNode,
        copySelectedNodes,
        pasteCopiedNodes,
        handleNodePromptChange,
        handleConfigNodeChange,
        toggleNodeFreeResize,
        toggleBatchExpanded,
        setBatchPrimary,
        duplicateBatchImage,
        deleteBatchImage,
        downloadNodeImage,
        downloadBatchImage,
        captureVideoNodeFrame,
        saveNodeAsset,
        createImageReversePromptNodes,
        cropImageNode,
        splitImageNode,
        upscaleImageNode,
    };
}
