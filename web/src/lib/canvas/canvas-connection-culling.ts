import type { CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

export type ConnectionBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

/**
 * Calculate bounding box for a connection line.
 * Used for viewport culling optimization.
 */
export function getConnectionBounds(from: CanvasNodeData, to: CanvasNodeData): ConnectionBounds {
  const startX = from.position.x + from.width;
  const startY = from.position.y + from.height / 2;
  const endX = to.position.x;
  const endY = to.position.y + to.height / 2;

  // Add bezier curve control point margin
  const dx = Math.abs(endX - startX);
  const curvature = Math.max(dx * 0.5, 50);

  return {
    minX: Math.min(startX, endX) - curvature,
    maxX: Math.max(startX, endX) + curvature,
    minY: Math.min(startY, endY) - 20,
    maxY: Math.max(startY, endY) + 20,
  };
}

/**
 * Check if a connection is visible within the viewport.
 */
export function isConnectionVisible(
  bounds: ConnectionBounds,
  viewportMinX: number,
  viewportMaxX: number,
  viewportMinY: number,
  viewportMaxY: number
): boolean {
  return !(
    bounds.maxX < viewportMinX ||
    bounds.minX > viewportMaxX ||
    bounds.maxY < viewportMinY ||
    bounds.minY > viewportMaxY
  );
}

/**
 * Filter connections to only those visible in the current viewport.
 * Dramatically improves rendering performance for large canvases.
 */
export function getVisibleConnections(
  connections: CanvasConnection[],
  nodes: CanvasNodeData[],
  viewport: ViewportTransform,
  containerWidth: number,
  containerHeight: number
): CanvasConnection[] {
  if (!connections.length || !nodes.length) return [];

  // Build node lookup map
  const nodeMap = new Map<string, CanvasNodeData>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
  }

  // Calculate viewport bounds in world coordinates
  const viewportMinX = -viewport.x / viewport.k;
  const viewportMaxX = viewportMinX + containerWidth / viewport.k;
  const viewportMinY = -viewport.y / viewport.k;
  const viewportMaxY = viewportMinY + containerHeight / viewport.k;

  // Add generous margin to catch curves that extend beyond node positions
  const margin = 200;

  return connections.filter((conn) => {
    const fromNode = nodeMap.get(conn.fromNodeId);
    const toNode = nodeMap.get(conn.toNodeId);

    // Skip if either node is missing
    if (!fromNode || !toNode) return false;

    // Calculate connection bounding box
    const bounds = getConnectionBounds(fromNode, toNode);

    // Check visibility with margin
    return isConnectionVisible(
      bounds,
      viewportMinX - margin,
      viewportMaxX + margin,
      viewportMinY - margin,
      viewportMaxY + margin
    );
  });
}
