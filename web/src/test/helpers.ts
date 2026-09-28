import { vi } from "vitest";
import type { CanvasNodeData, CanvasConnection, ViewportTransform } from "@/types/canvas";

/**
 * Create a mock canvas node for testing
 */
export function createMockNode(overrides?: Partial<CanvasNodeData>): CanvasNodeData {
  return {
    id: "node-1",
    type: "text",
    title: "Test Node",
    position: { x: 0, y: 0 },
    width: 200,
    height: 100,
    metadata: {},
    ...overrides,
  };
}

/**
 * Create a mock canvas connection for testing
 */
export function createMockConnection(overrides?: Partial<CanvasConnection>): CanvasConnection {
  return {
    id: "conn-1",
    fromNodeId: "node-1",
    toNodeId: "node-2",
    ...overrides,
  };
}

/**
 * Create a mock viewport transform for testing
 */
export function createMockViewport(overrides?: Partial<ViewportTransform>): ViewportTransform {
  return {
    x: 0,
    y: 0,
    k: 1,
    ...overrides,
  };
}

/**
 * Mock canvas store for testing
 */
export function createMockCanvasStore() {
  return {
    nodes: [],
    connections: [],
    viewport: createMockViewport(),
    selectedNodeIds: new Set<string>(),
    addNode: vi.fn(),
    updateNode: vi.fn(),
    deleteNode: vi.fn(),
    addConnection: vi.fn(),
    deleteConnection: vi.fn(),
    setViewport: vi.fn(),
    selectNode: vi.fn(),
    deselectAll: vi.fn(),
  };
}

/**
 * Wait for async operations to complete
 */
export function waitForAsync(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mock API response helper
 */
export function mockApiResponse<T>(data: T, delay = 0) {
  return new Promise<T>((resolve) => {
    setTimeout(() => resolve(data), delay);
  });
}

/**
 * Mock API error helper
 */
export function mockApiError(message: string, delay = 0) {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(message)), delay);
  });
}
