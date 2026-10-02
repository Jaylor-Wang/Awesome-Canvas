import { useMemo } from "react";
import type { CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

export type ViewportBounds = {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
};

/**
 * Computes an adaptive screen-space buffer that adjusts dynamically with scale and container dimensions.
 * Converts to world units so zooming out maintains an adequate pan cushion,
 * while preventing excessive off-screen node retention when zooming out to extremes.
 */
export function calculateDynamicWorldPadding(containerWidth: number, containerHeight: number, scale: number, basePadding = 250): number {
    const dimension = Math.max(containerWidth, containerHeight);
    // Screen buffer: ~20% of max dimension, bounded between 200px and 450px
    const screenBuffer = Math.min(Math.max(200, dimension * 0.2), 450);
    // Scale safeguard: avoid division by near-zero or negative scale
    const safeScale = Math.max(scale, 0.2);
    const worldPadding = screenBuffer / safeScale;
    // Bounded between basePadding and 1200 world units
    return Math.min(Math.max(worldPadding, basePadding), 1200);
}

/**
 * Calculates viewport bounds in canvas world coordinates.
 * Used for culling off-screen nodes with adaptive dynamic padding.
 */
export function calculateViewportBounds(viewport: ViewportTransform, containerWidth: number, containerHeight: number, padding?: number, dynamicPadding = true): ViewportBounds {
    const { x, y, k } = viewport;
    const worldPadding = dynamicPadding ? calculateDynamicWorldPadding(containerWidth, containerHeight, k, padding ?? 200) : (padding ?? 200);

    return {
        minX: -x / k - worldPadding,
        maxX: (containerWidth - x) / k + worldPadding,
        minY: -y / k - worldPadding,
        maxY: (containerHeight - y) / k + worldPadding,
    };
}
/**
 * Checks if a node is visible within viewport bounds.
 */
export function isNodeVisible(node: CanvasNodeData, bounds: ViewportBounds): boolean {
    const { position, width, height } = node;

    return !(position.x + width < bounds.minX || position.x > bounds.maxX || position.y + height < bounds.minY || position.y > bounds.maxY);
}

/**
 * Filters nodes to only those visible in the viewport.
 * Significantly improves performance for large canvases (100+ nodes).
 */
export function useVisibleNodes(nodes: CanvasNodeData[], viewport: ViewportTransform, containerWidth: number, containerHeight: number, enabled = true): CanvasNodeData[] {
    return useMemo(() => {
        if (!enabled) return nodes;

        const bounds = calculateViewportBounds(viewport, containerWidth, containerHeight);

        return nodes.filter((node) => isNodeVisible(node, bounds));
    }, [nodes, viewport, containerWidth, containerHeight, enabled]);
}

/**
 * Returns a Set of visible node IDs for efficient lookup.
 */
export function useVisibleNodeIds(nodes: CanvasNodeData[], viewport: ViewportTransform, containerWidth: number, containerHeight: number, enabled = true): Set<string> {
    return useMemo(() => {
        if (!enabled) return new Set(nodes.map((n) => n.id));

        const bounds = calculateViewportBounds(viewport, containerWidth, containerHeight);
        const visibleIds = new Set<string>();

        for (const node of nodes) {
            if (isNodeVisible(node, bounds)) {
                visibleIds.add(node.id);
            }
        }

        return visibleIds;
    }, [nodes, viewport, containerWidth, containerHeight, enabled]);
}

export type VisibleConnection = {
    connection: CanvasConnection;
    from: CanvasNodeData;
    to: CanvasNodeData;
};

export type CanvasViewportCullingParams = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    viewport: ViewportTransform;
    containerRect?: DOMRect | null;
    fallbackSize: { width: number; height: number };
    padding?: number;
    dynamicPadding?: boolean;
    enabled?: boolean;
};
/**
 * Combined viewport culling for nodes and connections.
 * Also provides an indexed nodeById map for O(1) lookups.
 */
export function useCanvasViewportCulling({ nodes, connections, viewport, containerRect, fallbackSize, padding = 280, dynamicPadding = true, enabled = true }: CanvasViewportCullingParams) {
    const viewBounds = useMemo(() => {
        const width = containerRect?.width || fallbackSize.width;
        const height = containerRect?.height || fallbackSize.height;
        const effectivePadding = dynamicPadding ? calculateDynamicWorldPadding(width, height, viewport.k, padding) : (padding ?? 280);
        const left = -viewport.x / viewport.k - effectivePadding;
        const top = -viewport.y / viewport.k - effectivePadding;
        return {
            left,
            top,
            right: left + width / viewport.k + effectivePadding * 2,
            bottom: top + height / viewport.k + effectivePadding * 2,
        };
    }, [containerRect?.height, containerRect?.width, dynamicPadding, fallbackSize.height, fallbackSize.width, padding, viewport.k, viewport.x, viewport.y]);
    const visibleNodes = useMemo(() => {
        if (!enabled) return nodes;
        return nodes.filter((node) => node.position.x + node.width > viewBounds.left && node.position.x < viewBounds.right && node.position.y + node.height > viewBounds.top && node.position.y < viewBounds.bottom);
    }, [enabled, nodes, viewBounds]);

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

    const visibleConnections = useMemo(() => {
        if (!enabled) {
            return connections.flatMap((connection) => {
                const from = nodeById.get(connection.fromNodeId);
                const to = nodeById.get(connection.toNodeId);
                return from && to ? [{ connection, from, to }] : [];
            });
        }
        return connections.flatMap((connection) => {
            const from = nodeById.get(connection.fromNodeId);
            const to = nodeById.get(connection.toNodeId);
            if (!from || !to) return [];
            const startX = from.position.x + from.width;
            const startY = from.position.y + from.height / 2;
            const endX = to.position.x;
            const endY = to.position.y + to.height / 2;
            const curvature = Math.max(Math.abs(endX - startX) * 0.5, 50);
            const inView = Math.max(startX + curvature, endX) > viewBounds.left && Math.min(startX, endX - curvature) < viewBounds.right && Math.max(startY, endY) > viewBounds.top && Math.min(startY, endY) < viewBounds.bottom;
            return inView ? [{ connection, from, to }] : [];
        });
    }, [connections, enabled, nodeById, viewBounds]);

    return {
        viewBounds,
        visibleNodes,
        visibleConnections,
        nodeById,
    };
}

export const useViewportCulling = useCanvasViewportCulling;
