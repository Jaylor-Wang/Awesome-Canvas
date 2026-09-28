import { useMemo } from "react";
import type { CanvasNodeData, ViewportTransform } from "@/types/canvas";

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
