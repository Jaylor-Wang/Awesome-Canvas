import { useMemo, useRef } from "react";
import type { CanvasNodeData } from "@/types/canvas";

/**
 * Provides stable callback references for CanvasNode event handlers.
 * Prevents unnecessary re-renders by keeping callback identities stable across renders.
 */
export function useStableNodeCallbacks<T extends Record<string, (...args: unknown[]) => unknown>>(callbacks: T): T {
  const callbacksRef = useRef(callbacks);
  
  // Update ref with latest callbacks
  callbacksRef.current = callbacks;
  
  // Create stable wrapper functions that delegate to the latest callbacks
  const stableCallbacks = useMemo(() => {
    const stable = {} as T;
    
    for (const key in callbacks) {
      stable[key] = ((...args: unknown[]) => {
        return callbacksRef.current[key](...args);
      }) as T[Extract<keyof T, string>];
    }
    
    return stable;
  }, [callbacks]);
  
  return stableCallbacks;
}

export type NodeEventHandlers = {
  onMouseDown: (event: React.MouseEvent, nodeId: string) => void;
  onSelectCapture: (event: React.MouseEvent, nodeId: string) => void;
  onHoverStart: (nodeId: string) => void;
  onHoverEnd: (nodeId: string) => void;
  onConnectStart: (nodeId: string, handleType: "input" | "output") => void;
  onResizeStart: (nodeId: string) => void;
  onResize: (nodeId: string, width: number, height: number) => void;
  onResizeEnd: (nodeId: string) => void;
  onContentChange: (nodeId: string, content: string) => void;
  onTitleChange: (nodeId: string, title: string) => void;
  onToggleBatch: (nodeId: string) => void;
  onSetBatchPrimary: (nodeId: string, imageId: string) => void;
  onDuplicateBatchImage: (nodeId: string, imageId: string) => void;
  onDownloadBatchImage: (nodeId: string, imageId: string) => void;
  onRetryBatchImage: (nodeId: string, imageId: string) => void;
  onDeleteBatchImage: (nodeId: string, imageId: string) => void;
  onRetry: (nodeId: string) => void;
  onViewImage: (nodeId: string, imageId?: string) => void;
  onSelectReference: (nodeId: string) => void;
  onContextMenu: (event: React.MouseEvent, nodeId: string) => void;
};

/**
 * Creates optimized node props with stable callback references.
 * Reduces unnecessary re-renders by memoizing props that don't change between renders.
 */
export function useOptimizedNodeProps(
  node: CanvasNodeData,
  handlers: NodeEventHandlers,
  extraProps: Record<string, unknown> = {}
) {
  const stableHandlers = useStableNodeCallbacks(handlers as Record<string, (...args: unknown[]) => unknown>) as NodeEventHandlers;
  
  // Memoize props object to prevent identity changes
  return useMemo(
    () => ({
      data: node,
      ...stableHandlers,
      ...extraProps,
    }),
    [node, stableHandlers, extraProps]
  );
}
