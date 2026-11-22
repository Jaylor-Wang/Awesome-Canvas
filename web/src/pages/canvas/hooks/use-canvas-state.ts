import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, Position, SelectionBox, ViewportTransform, ContextMenuState, ConnectionHandle } from "@/types/canvas";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";

export type CanvasStateRefs = {
    nodesRef: React.RefObject<CanvasNodeData[]>;
    connectionsRef: React.RefObject<CanvasConnection[]>;
    selectedNodeIdsRef: React.RefObject<Set<string>>;
    viewportRef: React.RefObject<ViewportTransform>;
    connectingParamsRef: React.RefObject<ConnectionHandle | null>;
    connectionTargetNodeIdRef: React.RefObject<string | null>;
    selectionBoxRef: React.RefObject<SelectionBox | null>;
    pendingConnectionCreateRef: React.RefObject<PendingConnectionCreate | null>;
};

export type CanvasState = {
    // Core canvas state
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    viewport: ViewportTransform;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;

    // Selection state
    selectedNodeIds: Set<string>;
    selectedConnectionId: string | null;
    hoveredNodeId: string | null;

    // Interaction state (mouseWorld & selectionBox live in useCanvasUiStore to avoid 60fps page rerenders)
    connectingParams: ConnectionHandle | null;
    connectionTargetNodeId: string | null;
    pendingConnectionCreate: PendingConnectionCreate | null;
    contextMenu: ContextMenuState | null;
    nodeCreatePosition: Position | null;

    // UI state
    canvasTool: "select" | "pan";
    size: { width: number; height: number };
    isMiniMapOpen: boolean;
    clearConfirmOpen: boolean;
    assetPickerOpen: boolean;
    projectLoaded: boolean;

    // Node-specific UI state
    toolbarNodeId: string | null;
    nodeImageSettingsOpen: boolean;
    dialogNodeId: string | null;
    infoNodeId: string | null;
    cropNodeId: string | null;
    maskEditNodeId: string | null;
    splitNodeId: string | null;
    upscaleNodeId: string | null;
    superResolveNodeId: string | null;
    angleNodeId: string | null;
    previewNodeId: string | null;
    previewImageId: string | null;
    runningNodeId: string | null;
    referencePickerNodeId: string | null;
    expandedBatchNodeIds: Set<string>;

    // Drag state
    isNodeDragging: boolean;
    isNodeResizing: boolean;
    dropTargetGroupId: string | null;

    // Project title editing
    titleEditing: boolean;
    titleDraft: string;

    // History state
    historyState: { canUndo: boolean; canRedo: boolean };
};

export type CanvasStateSetters = {
    setNodes: React.Dispatch<React.SetStateAction<CanvasNodeData[]>>;
    setConnections: React.Dispatch<React.SetStateAction<CanvasConnection[]>>;
    setChatSessions: React.Dispatch<React.SetStateAction<CanvasAssistantSession[]>>;
    setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
    setViewport: React.Dispatch<React.SetStateAction<ViewportTransform>>;
    setBackgroundMode: React.Dispatch<React.SetStateAction<CanvasBackgroundMode>>;
    setShowImageInfo: React.Dispatch<React.SetStateAction<boolean>>;

    setSelectedNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    setSelectedConnectionId: React.Dispatch<React.SetStateAction<string | null>>;
    setHoveredNodeId: React.Dispatch<React.SetStateAction<string | null>>;

    setConnectingParams: React.Dispatch<React.SetStateAction<ConnectionHandle | null>>;
    setConnectionTargetNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPendingConnectionCreate: React.Dispatch<React.SetStateAction<PendingConnectionCreate | null>>;
    setMouseWorld: React.Dispatch<React.SetStateAction<Position>>;
    setSelectionBox: React.Dispatch<React.SetStateAction<SelectionBox | null>>;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState | null>>;
    setNodeCreatePosition: React.Dispatch<React.SetStateAction<Position | null>>;

    setCanvasTool: React.Dispatch<React.SetStateAction<"select" | "pan">>;
    setSize: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
    setIsMiniMapOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setClearConfirmOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAssetPickerOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setProjectLoaded: React.Dispatch<React.SetStateAction<boolean>>;

    setToolbarNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setNodeImageSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setDialogNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setInfoNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setCropNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setMaskEditNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setSplitNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setUpscaleNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setSuperResolveNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setAngleNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPreviewNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setPreviewImageId: React.Dispatch<React.SetStateAction<string | null>>;
    setRunningNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setReferencePickerNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setExpandedBatchNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;

    setIsNodeDragging: React.Dispatch<React.SetStateAction<boolean>>;
    setIsNodeResizing: React.Dispatch<React.SetStateAction<boolean>>;
    setDropTargetGroupId: React.Dispatch<React.SetStateAction<string | null>>;

    setTitleEditing: React.Dispatch<React.SetStateAction<boolean>>;
    setTitleDraft: React.Dispatch<React.SetStateAction<string>>;

    setHistoryState: React.Dispatch<React.SetStateAction<{ canUndo: boolean; canRedo: boolean }>>;
};

/**
 * Central canvas state management hook.
 * Consolidates canvas React state with memoized stable setters/refs and delegates
 * high-frequency transient states (mouseWorld, selectionBox) to useCanvasUiStore.
 */
export function useCanvasState() {
    // Core canvas state
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);

    // Selection state
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(() => new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

    // Interaction state
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);

    // UI state
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [projectLoaded, setProjectLoaded] = useState(false);

    // Node-specific UI state
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);
    const [expandedBatchNodeIds, setExpandedBatchNodeIds] = useState<Set<string>>(() => new Set());

    // Drag state
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);

    // Project title editing
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");

    // History state
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

    // Refs for stable access in callbacks
    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef<SelectionBox | null>(null);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);

    const setMouseWorld: React.Dispatch<React.SetStateAction<Position>> = useCallback((value) => {
        const store = useCanvasUiStore.getState();
        const next = typeof value === "function" ? value(store.mouseWorld) : value;
        store.setMouseWorld(next);
    }, []);

    const setSelectionBox: React.Dispatch<React.SetStateAction<SelectionBox | null>> = useCallback((value) => {
        const store = useCanvasUiStore.getState();
        const next = typeof value === "function" ? value(store.selectionBox) : value;
        selectionBoxRef.current = next;
        store.setSelectionBox(next);
    }, []);

    useEffect(() => {
        return () => {
            selectionBoxRef.current = null;
            useCanvasUiStore.getState().resetInteractionState();
        };
    }, []);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    // Utility to convert screen coordinates to canvas world coordinates
    const screenToCanvas = useCallback((clientX: number, clientY: number, containerRect: DOMRect | null) => {
        const currentViewport = viewportRef.current;
        const localX = clientX - (containerRect?.left || 0);
        const localY = clientY - (containerRect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const state: CanvasState = {
        nodes,
        connections,
        chatSessions,
        activeChatId,
        viewport,
        backgroundMode,
        showImageInfo,
        selectedNodeIds,
        selectedConnectionId,
        hoveredNodeId,
        connectingParams,
        connectionTargetNodeId,
        pendingConnectionCreate,
        contextMenu,
        nodeCreatePosition,
        canvasTool,
        size,
        isMiniMapOpen,
        clearConfirmOpen,
        assetPickerOpen,
        projectLoaded,
        toolbarNodeId,
        nodeImageSettingsOpen,
        dialogNodeId,
        infoNodeId,
        cropNodeId,
        maskEditNodeId,
        splitNodeId,
        upscaleNodeId,
        superResolveNodeId,
        angleNodeId,
        previewNodeId,
        previewImageId,
        runningNodeId,
        referencePickerNodeId,
        expandedBatchNodeIds,
        isNodeDragging,
        isNodeResizing,
        dropTargetGroupId,
        titleEditing,
        titleDraft,
        historyState,
    };

    // React useState setters and useCallback store dispatchers are referentially stable.
    const setters = useMemo<CanvasStateSetters>(
        () => ({
            setNodes,
            setConnections,
            setChatSessions,
            setActiveChatId,
            setViewport,
            setBackgroundMode,
            setShowImageInfo,
            setSelectedNodeIds,
            setSelectedConnectionId,
            setHoveredNodeId,
            setConnectingParams,
            setConnectionTargetNodeId,
            setPendingConnectionCreate,
            setMouseWorld,
            setSelectionBox,
            setContextMenu,
            setNodeCreatePosition,
            setCanvasTool,
            setSize,
            setIsMiniMapOpen,
            setClearConfirmOpen,
            setAssetPickerOpen,
            setProjectLoaded,
            setToolbarNodeId,
            setNodeImageSettingsOpen,
            setDialogNodeId,
            setInfoNodeId,
            setCropNodeId,
            setMaskEditNodeId,
            setSplitNodeId,
            setUpscaleNodeId,
            setSuperResolveNodeId,
            setAngleNodeId,
            setPreviewNodeId,
            setPreviewImageId,
            setRunningNodeId,
            setReferencePickerNodeId,
            setExpandedBatchNodeIds,
            setIsNodeDragging,
            setIsNodeResizing,
            setDropTargetGroupId,
            setTitleEditing,
            setTitleDraft,
            setHistoryState,
        }),
        [setMouseWorld, setSelectionBox],
    );

    const refs = useMemo<CanvasStateRefs>(
        () => ({
            nodesRef,
            connectionsRef,
            selectedNodeIdsRef,
            viewportRef,
            connectingParamsRef,
            connectionTargetNodeIdRef,
            selectionBoxRef,
            pendingConnectionCreateRef,
        }),
        [],
    );

    return {
        state,
        setters,
        refs,
        screenToCanvas,
    };
}
