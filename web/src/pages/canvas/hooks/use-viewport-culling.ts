import { useMemo } from "react";
import type { CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

export type ViewportBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

/**
 * Calculates viewport bounds in canvas world coordinates.
 * Used for culling off-screen nodes.
 */
export function calculateViewportBounds(
  viewport: ViewportTransform,
  containerWidth: number,
  containerHeight: number,
  padding = 200 // Extra padding to prevent pop-in during pan
): ViewportBounds {
  const { x, y, k } = viewport;
  
  return {
    minX: (-x - padding) / k,
    maxX: (containerWidth - x + padding) / k,
    minY: (-y - padding) / k,
    maxY: (containerHeight - y + padding) / k,
  };
}

/**
 * Checks if a node is visible within viewport bounds.
 */
export function isNodeVisible(node: CanvasNodeData, bounds: ViewportBounds): boolean {
  const { position, width, height } = node;
  
  return !(
    position.x + width < bounds.minX ||
    position.x > bounds.maxX ||
    position.y + height < bounds.minY ||
    position.y > bounds.maxY
  );
}

/**
 * Filters nodes to only those visible in the viewport.
 * Significantly improves performance for large canvases (100+ nodes).
 */
export function useVisibleNodes(
  nodes: CanvasNodeData[],
  viewport: ViewportTransform,
  containerWidth: number,
  containerHeight: number,
  enabled = true
): CanvasNodeData[] {
  return useMemo(() => {
    if (!enabled) return nodes;
    
    const bounds = calculateViewportBounds(viewport, containerWidth, containerHeight);
    
    return nodes.filter((node) => isNodeVisible(node, bounds));
  }, [nodes, viewport, containerWidth, containerHeight, enabled]);
}

/**
 * Returns a Set of visible node IDs for efficient lookup.
 */
export function useVisibleNodeIds(
  nodes: CanvasNodeData[],
  viewport: ViewportTransform,
  containerWidth: number,
  containerHeight: number,
  enabled = true
): Set<string> {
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
  enabled?: boolean;
};

/**
 * Combined viewport culling for nodes and connections.
 * Also provides an indexed nodeById map for O(1) lookups.
 */
export function useCanvasViewportCulling({
  nodes,
  connections,
  viewport,
  containerRect,
  fallbackSize,
  padding = 280,
  enabled = true,
}: CanvasViewportCullingParams) {
  const viewBounds = useMemo(() => {
    const width = containerRect?.width || fallbackSize.width;
    const height = containerRect?.height || fallbackSize.height;
    const left = -viewport.x / viewport.k - padding;
    const top = -viewport.y / viewport.k - padding;
    return {
      left,
      top,
      right: left + width / viewport.k + padding * 2,
      bottom: top + height / viewport.k + padding * 2,
    };
  }, [containerRect?.height, containerRect?.width, fallbackSize.height, fallbackSize.width, padding, viewport.k, viewport.x, viewport.y]);

  const visibleNodes = useMemo(() => {
    if (!enabled) return nodes;
    return nodes.filter(
      (node) =>
        node.position.x + node.width > viewBounds.left &&
        node.position.x < viewBounds.right &&
        node.position.y + node.height > viewBounds.top &&
        node.position.y < viewBounds.bottom,
    );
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
      const inView =
        Math.max(startX + curvature, endX) > viewBounds.left &&
        Math.min(startX, endX - curvature) < viewBounds.right &&
        Math.max(startY, endY) > viewBounds.top &&
        Math.min(startY, endY) < viewBounds.bottom;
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
