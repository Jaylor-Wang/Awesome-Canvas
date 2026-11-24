import { create } from "zustand";

import type { CanvasAgentOp, CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";

/**
 * MCP 协议状态管理
 *
 * 专注于 MCP 连接状态和画布上下文同步，不再维护内置 Agent UI 状态。
 * 外部 Agent（OMP / Antigravity）通过 MCP 协议控制画布。
 */

export type McpCanvasContext = {
    snapshot: CanvasAgentSnapshot;
    applyOps: (ops?: CanvasAgentOp[]) => CanvasAgentSnapshot;
    undoOps: () => CanvasAgentSnapshot | null;
    canUndo: boolean;
};

type McpStore = {
    connected: boolean;
    clientCount: number;
    canvasContext: McpCanvasContext | null;
    setMcpState: (patch: Partial<Omit<McpStore, "setMcpState" | "setCanvasContext">>) => void;
    setCanvasContext: (context: McpCanvasContext | null) => void;
};

export const useMcpStore = create<McpStore>((set) => ({
    connected: false,
    clientCount: 0,
    canvasContext: null,

    setMcpState: (patch) => set(patch),
    setCanvasContext: (context) => set({ canvasContext: context }),
}));
