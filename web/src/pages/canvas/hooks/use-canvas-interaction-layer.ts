import { useCallback, useEffect, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

import { CanvasNodeType, type CanvasNodeData, type ConnectionHandle, type ContextMenuState, type Position, type SelectionBox, type ViewportTransform } from "@/types/canvas";
import type { PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import type { ConnectionDropTarget } from "./use-canvas-connection-manager";
import { canGroupSelectedNodes, canUngroupSelectedNodes, findContainingGroupId, findGroupDropTarget, snapNodesIntoGroup } from "@/lib/canvas/canvas-node-geometry";
import { getNodeDefinition } from "@/lib/canvas/node-registry";

export interface CanvasInteractionLayerParams {
    nodesRef: React.RefObject<CanvasNodeData[]>;
    selectedNodeIdsRef: React.RefObject<Set<string>>;
    viewportRef: React.RefObject<ViewportTransform>;
    connectingParamsRef: React.RefObject<ConnectionHandle | null>;
    connectionTargetNodeIdRef: React.RefObject<string | null>;
    selectionBoxRef: React.RefObject<SelectionBox | null>;
    pendingConnectionCreateRef: React.RefObject<PendingConnectionCreate | null>;
    historyPausedRef: React.RefObject<boolean>;
    nodeDraggingRef: React.RefObject<boolean>;

    setNodes: React.Dispatch<React.SetStateAction<CanvasNodeData[]>>;
    setSelectedNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    setSelectedConnectionId: React.Dispatch<React.SetStateAction<string | null>>;
    setHoveredNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setToolbarNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setDialogNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setInfoNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setCropNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setMaskEditNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState | null>>;
    setNodeCreatePosition: React.Dispatch<React.SetStateAction<Position | null>>;
    setSelectionBox: React.Dispatch<React.SetStateAction<SelectionBox | null>>;
    setConnectingParams: React.Dispatch<React.SetStateAction<ConnectionHandle | null>>;
    setConnectionTargetNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPendingConnectionCreate: React.Dispatch<React.SetStateAction<PendingConnectionCreate | null>>;
    setMouseWorld: React.Dispatch<React.SetStateAction<Position>>;
    setIsNodeDragging: React.Dispatch<React.SetStateAction<boolean>>;
    setDropTargetGroupId: React.Dispatch<React.SetStateAction<string | null>>;

    screenToCanvas: (clientX: number, clientY: number) => Position;
    getConnectionDropTarget: (clientX: number, clientY: number, current: ConnectionHandle) => ConnectionDropTarget;
    connectNodes: (current: ConnectionHandle, targetNodeId: string) => void;
    setConnecting: (next: ConnectionHandle | null) => void;
    cancelPendingConnectionCreate: () => void;
    undoCanvas: () => void;
    redoCanvas: () => void;
    groupSelection: () => void;
    ungroupSelection: () => void;
    copySelectedNodes: () => void;
    pasteCopiedNodes: () => boolean;
    pasteSystemClipboard: () => Promise<void>;
    deleteNodes: (nodeIds: Set<string>) => void;
    deleteConnection: (connectionId: string) => void;
    selectedConnectionId: string | null;
}

export function useCanvasInteractionLayer({
    nodesRef,
    selectedNodeIdsRef,
    viewportRef,
    connectingParamsRef,
    connectionTargetNodeIdRef,
    selectionBoxRef,
    pendingConnectionCreateRef,
    historyPausedRef,
    nodeDraggingRef,
    setNodes,
    setSelectedNodeIds,
    setSelectedConnectionId,
    setHoveredNodeId,
    setToolbarNodeId,
    setDialogNodeId,
    setInfoNodeId,
    setCropNodeId,
    setMaskEditNodeId,
    setContextMenu,
    setNodeCreatePosition,
    setSelectionBox,
    setConnectionTargetNodeId,
    setPendingConnectionCreate,
    setMouseWorld,
    setIsNodeDragging,
    setDropTargetGroupId,
    screenToCanvas,
    getConnectionDropTarget,
    connectNodes,
    setConnecting,
    cancelPendingConnectionCreate,
    undoCanvas,
    redoCanvas,
    groupSelection,
    ungroupSelection,
    copySelectedNodes,
    pasteCopiedNodes,
    pasteSystemClipboard,
    deleteNodes,
    deleteConnection,
    selectedConnectionId,
}: CanvasInteractionLayerParams) {
    const rafRef = useRef<number | null>(null);
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        initialSelectedNodes: Map<string, { x: number; y: number }>;
        movedIds: Set<string>;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: new Map(),
        movedIds: new Set(),
    });

    const selectNodeByEvent = useCallback(
        (event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
            const nextSelected = new Set(selectedNodeIdsRef.current);
            if (event.shiftKey || event.metaKey || event.ctrlKey) {
                if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
                else nextSelected.add(nodeId);
            } else if (!nextSelected.has(nodeId)) {
                nextSelected.clear();
                nextSelected.add(nodeId);
            }
            setSelectedNodeIds(nextSelected);
            const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
            setToolbarNodeId(soloId);
            return { nextSelected, soloId };
        },
        [selectedNodeIdsRef, setSelectedNodeIds, setToolbarNodeId],
    );

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [
            cancelPendingConnectionCreate,
            pendingConnectionCreateRef,
            screenToCanvas,
            selectedNodeIdsRef,
            selectionBoxRef,
            setContextMenu,
            setDialogNodeId,
            setHoveredNodeId,
            setNodeCreatePosition,
            setSelectedConnectionId,
            setSelectedNodeIds,
            setSelectionBox,
            setToolbarNodeId,
        ],
    );

    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent, setContextMenu, setHoveredNodeId, setSelectedConnectionId],
    );

    const handleNodeMouseDown = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            event.stopPropagation();
            const currentNodes = nodesRef.current;
            const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
            pendingSelectionRef.current = null;
            const dragIds = new Set(nextSelected);
            currentNodes.forEach((node) => {
                if (!nextSelected.has(node.id)) return;
                if (node.type === CanvasNodeType.Group) {
                    currentNodes.forEach((child) => {
                        if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                    });
                }
            });
            const initialSelectedNodes = new Map(currentNodes.filter((node) => dragIds.has(node.id)).map((node): [string, { x: number; y: number }] => [node.id, { x: node.position.x, y: node.position.y }]));
            dragRef.current = {
                isDraggingNode: true,
                hasMoved: false,
                startX: event.clientX,
                startY: event.clientY,
                initialSelectedNodes,
                movedIds: new Set(initialSelectedNodes.keys()),
            };
            historyPausedRef.current = true;
            nodeDraggingRef.current = true;
            setIsNodeDragging(true);
        },
        [historyPausedRef, nodeDraggingRef, nodesRef, selectNodeByEvent, setIsNodeDragging],
    );

    const finishNodeDrag = useCallback(
        (clientX?: number, clientY?: number) => {
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
            if (!dragRef.current.isDraggingNode) return;

            const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.size === 1;
            const clickedNodeId = dragRef.current.initialSelectedNodes.keys().next().value;
            const currentViewport = viewportRef.current;
            const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
            const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
            const initialPositions = dragRef.current.initialSelectedNodes;
            const movedIds = dragRef.current.movedIds;

            historyPausedRef.current = false;
            nodeDraggingRef.current = false;
            setIsNodeDragging(false);
            setDropTargetGroupId(null);
            if (dragRef.current.hasMoved && clientX != null && clientY != null) {
                setNodes((prev) => {
                    const moved = prev.map((node) => {
                        const initial = initialPositions.get(node.id);
                        return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                    });
                    const targetGroup = findGroupDropTarget(movedIds, moved);
                    if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                    return moved.map((node) => {
                        if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                        const groupId = findContainingGroupId(node, moved);
                        if (node.metadata?.groupId === groupId) return node;
                        return { ...node, metadata: { ...node.metadata, groupId } };
                    });
                });
            }

            dragRef.current.isDraggingNode = false;
            dragRef.current.hasMoved = false;
            dragRef.current.initialSelectedNodes = new Map();
            dragRef.current.movedIds = new Set();
            if (wasClick && clickedNodeId) {
                const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
                const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
                if (clickedDefinition?.hidePanel) {
                    setDialogNodeId((current) => (current === clickedNodeId ? current : null));
                } else if (clickedNode?.type !== CanvasNodeType.Group) {
                    setDialogNodeId(clickedNodeId);
                }
            }
        },
        [historyPausedRef, nodeDraggingRef, nodesRef, setDialogNodeId, setDropTargetGroupId, setIsNodeDragging, setNodes, viewportRef],
    );

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                const movedIds = dragRef.current.movedIds;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    const previewNodes = nodesRef.current.map((node) => {
                        const initial = initialPositions.get(node.id);
                        return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                    });
                    setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);
                    setNodes((prev) =>
                        prev.map((node) => {
                            const initial = initialPositions.get(node.id);
                            return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                        }),
                    );
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [connectingParamsRef, connectionTargetNodeIdRef, getConnectionDropTarget, nodesRef, pendingConnectionCreateRef, screenToCanvas, setConnectionTargetNodeId, setDropTargetGroupId, setMouseWorld, setNodes, viewportRef],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current.forEach((node) => {
                const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;
                if (intersects) nextSelected.add(node.id);
            });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [nodesRef, screenToCanvas, selectionBoxRef, setSelectedNodeIds, setSelectionBox],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, connectingParamsRef, finishNodeDrag, getConnectionDropTarget, pendingConnectionCreateRef, screenToCanvas, selectionBoxRef, setConnecting, setMouseWorld, setPendingConnectionCreate, setSelectionBox],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]"))
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                if (event.shiftKey) {
                    if (canUngroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                        event.preventDefault();
                        ungroupSelection();
                    }
                    return;
                }
                if (canGroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                    event.preventDefault();
                    groupSelection();
                }
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [
        copySelectedNodes,
        deleteConnection,
        deleteNodes,
        groupSelection,
        nodesRef,
        pasteCopiedNodes,
        pasteSystemClipboard,
        redoCanvas,
        selectedConnectionId,
        selectedNodeIdsRef,
        setConnecting,
        setContextMenu,
        setCropNodeId,
        setDialogNodeId,
        setHoveredNodeId,
        setInfoNodeId,
        setMaskEditNodeId,
        setNodeCreatePosition,
        setPendingConnectionCreate,
        setSelectedConnectionId,
        setSelectedNodeIds,
        setSelectionBox,
        setToolbarNodeId,
        undoCanvas,
        ungroupSelection,
    ]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [connectionTargetNodeIdRef, screenToCanvas, setConnecting, setConnectionTargetNodeId, setMouseWorld, setSelectedConnectionId],
    );

    return {
        handleCanvasMouseDown,
        handleNodeSelectCapture,
        handleNodeMouseDown,
        handleConnectStart,
        finishNodeDrag,
        selectNodeByEvent,
    };
}
