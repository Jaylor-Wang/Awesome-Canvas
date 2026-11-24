import { nanoid } from "nanoid";

import i18n from "@/i18n";
import { getNodeSpec, isRegisteredNodeType } from "@/lib/canvas/node-registry";
import { CanvasNodeType, type CanvasConnection, type CanvasConnectionMetadata, type CanvasConnectionRole, type CanvasNodeData, type CanvasNodeMetadata, type CanvasNodeTypeId, type ViewportTransform } from "@/types/canvas";

const VALID_CONNECTION_ROLES = new Set<CanvasConnectionRole>(["general", "character", "style", "first_frame", "last_frame"]);

function normalizeConnectionMetadata(metadata?: CanvasConnectionMetadata, role?: CanvasConnectionRole): CanvasConnectionMetadata | undefined {
    const candidate = metadata?.role ?? role;
    if (!candidate || candidate === "general" || !VALID_CONNECTION_ROLES.has(candidate)) return undefined;
    return { role: candidate };
}

export type CanvasAgentOp =
    | { type: "add_node"; id?: string; nodeType?: CanvasNodeTypeId; title?: string; position?: { x: number; y: number }; x?: number; y?: number; width?: number; height?: number; metadata?: CanvasNodeMetadata }
    | { type: "update_node"; id: string; patch?: Partial<CanvasNodeData>; metadata?: CanvasNodeMetadata }
    | { type: "delete_node"; id?: string; ids?: string[]; nodeType?: CanvasNodeTypeId }
    | { type: "delete_connections"; id?: string; ids?: string[]; all?: boolean }
    | { type: "connect_nodes"; id?: string; fromNodeId: string; toNodeId: string; metadata?: CanvasConnectionMetadata; role?: CanvasConnectionRole }
    | { type: "set_viewport"; viewport: ViewportTransform }
    | { type: "select_nodes"; ids: string[] }
    | { type: "run_generation"; nodeId: string; mode?: "text" | "image" | "video" | "audio"; prompt?: string };

export type CanvasAgentSnapshot = {
    projectId: string;
    title: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: string[];
    viewport: ViewportTransform;
    appliedOps?: AppliedOpResult[];
};

export type AppliedOpResult = {
    index: number;
    type: string;
    success: boolean;
    /** A queued operation was accepted for dispatch, not completed. */
    status?: "queued";
    id?: string;
    error?: string;
};

export function summarizeCanvasAgentOps(ops?: CanvasAgentOp[]) {
    const counts = (Array.isArray(ops) ? ops : []).reduce<Record<string, number>>((acc, op) => {
        if (!op?.type) return acc;
        acc[op.type] = (acc[op.type] || 0) + 1;
        return acc;
    }, {});
    return Object.entries(counts)
        .map(([type, count]) => `${opLabel(type)} ${count}`)
        .join("，");
}

export function applyCanvasAgentOps(snapshot: CanvasAgentSnapshot, ops?: CanvasAgentOp[]) {
    let nodes = snapshot.nodes;
    let connections = snapshot.connections;
    let selectedNodeIds = snapshot.selectedNodeIds;
    let viewport = snapshot.viewport;
    const appliedOps: AppliedOpResult[] = [];

    (Array.isArray(ops) ? ops : []).forEach((op, index) => {
        if (!op?.type) return;
        if (op.type === "add_node") {
            const nodeType = op.nodeType && isRegisteredNodeType(op.nodeType) ? op.nodeType : CanvasNodeType.Text;
            const spec = getNodeSpec(nodeType);
            const nodeId = op.id || `${nodeType}-${Date.now()}-${index}`;
            const node: CanvasNodeData = {
                id: nodeId,
                type: nodeType,
                title: op.title || spec.title,
                position: op.position || { x: op.x ?? index * 36, y: op.y ?? index * 36 },
                width: op.width || spec.width,
                height: op.height || spec.height,
                metadata: { ...spec.metadata, ...op.metadata },
            };
            nodes = [...nodes, node];
            selectedNodeIds = [node.id];
            appliedOps.push({ index, type: op.type, success: true, id: nodeId });
            return;
        }
        if (op.type === "update_node") {
            if (!op.id) {
                appliedOps.push({ index, type: op.type, success: false, error: "Missing node id" });
                return;
            }
            const exists = nodes.some((node) => node.id === op.id);
            if (!exists) {
                appliedOps.push({ index, type: op.type, success: false, id: op.id, error: "Node not found" });
                return;
            }
            nodes = nodes.map((node) => (node.id === op.id ? { ...node, ...op.patch, metadata: { ...node.metadata, ...op.patch?.metadata, ...op.metadata } } : node));
            appliedOps.push({ index, type: op.type, success: true, id: op.id });
            return;
        }
        if (op.type === "delete_node") {
            const ids = new Set(op.ids || (op.id ? [op.id] : op.nodeType ? nodes.filter((node) => node.type === op.nodeType).map((node) => node.id) : []));
            nodes = nodes.filter((node) => !ids.has(node.id));
            connections = connections.filter((conn) => !ids.has(conn.fromNodeId) && !ids.has(conn.toNodeId));
            selectedNodeIds = selectedNodeIds.filter((id) => !ids.has(id));
            appliedOps.push({ index, type: op.type, success: true, id: op.id || Array.from(ids).join(",") });
            return;
        }
        if (op.type === "delete_connections") {
            const ids = new Set(op.ids || (op.id ? [op.id] : []));
            connections = op.all ? [] : connections.filter((conn) => !ids.has(conn.id));
            appliedOps.push({ index, type: op.type, success: true, id: op.id || Array.from(ids).join(",") });
            return;
        }
        if (op.type === "connect_nodes") {
            if (!op.fromNodeId || !op.toNodeId) {
                appliedOps.push({ index, type: op.type, success: false, error: "Missing fromNodeId or toNodeId" });
                return;
            }
            const exists = connections.some((conn) => conn.fromNodeId === op.fromNodeId && conn.toNodeId === op.toNodeId);
            const hasNodes = nodes.some((node) => node.id === op.fromNodeId) && nodes.some((node) => node.id === op.toNodeId);
            if (!exists && hasNodes) {
                const connId = op.id || nanoid();
                const metadata = normalizeConnectionMetadata(op.metadata, op.role);
                connections = [...connections, { id: connId, fromNodeId: op.fromNodeId, toNodeId: op.toNodeId, ...(metadata ? { metadata } : {}) }];
                appliedOps.push({ index, type: op.type, success: true, id: connId });
            } else {
                appliedOps.push({ index, type: op.type, success: false, error: exists ? "Connection already exists" : "One or both nodes not found" });
            }
            return;
        }
        if (op.type === "set_viewport") {
            if (op.viewport) viewport = op.viewport;
            appliedOps.push({ index, type: op.type, success: Boolean(op.viewport) });
            return;
        }
        if (op.type === "select_nodes") {
            selectedNodeIds = (op.ids || []).filter((id) => nodes.some((node) => node.id === id));
            appliedOps.push({ index, type: op.type, success: true });
            return;
        }
        appliedOps.push({ index, type: op.type, success: true });
    });

    return { ...snapshot, nodes, connections, selectedNodeIds, viewport, appliedOps };
}

function opLabel(type: string) {
    return i18n.t(`canvas.agentOps.${type}`, { defaultValue: type });
}
