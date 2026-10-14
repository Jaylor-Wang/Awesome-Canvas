import { toolInputSchemas, toolNames, type ToolName } from "./schemas.js";
import type { CanvasNode, CanvasSnapshot } from "./types.js";

/** 判断传入名称是否为已注册的画布工具。 */
export function isToolName(name: unknown): name is ToolName {
    return typeof name === "string" && toolNames.includes(name as ToolName);
}

/** 按工具名称校验并解析调用参数。 */
export function parseToolInput(name: ToolName, input: unknown) {
    return toolInputSchemas[name].parse(input ?? {});
}

export type CanvasStateQuery = {
    revision?: number;
    nodeTypes?: string[];
    nodeIds?: string[];
    summaryOnly?: boolean;
};

export type CanvasSnapshotSummary = {
    totalNodes: number;
    totalConnections: number;
    runningCount: number;
    failedCount: number;
    selectedNodeIds: string[];
};

/** 压缩画布快照，避免向 Agent 返回过长的节点内容和 Base64 图片；支持类型投影与轻量 summary。 */
export function compactCanvasState(state: CanvasSnapshot | null, query?: CanvasStateQuery) {
    if (!state) {
        throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
    }

    const allNodes = state.nodes || [];
    const runningCount = allNodes.filter((node) => node.metadata?.status === "loading" || node.metadata?.status === "running").length;
    const failedCount = allNodes.filter((node) => node.metadata?.status === "error" || node.metadata?.status === "failed").length;
    const summary: CanvasSnapshotSummary = {
        totalNodes: allNodes.length,
        totalConnections: (state.connections || []).length,
        runningCount,
        failedCount,
        selectedNodeIds: state.selectedNodeIds || [],
    };

    if (query?.summaryOnly) {
        return {
            projectId: state.projectId,
            title: state.title,
            revision: state.revision,
            viewport: state.viewport,
            summary,
        };
    }

    let filteredNodes = allNodes;
    if (Array.isArray(query?.nodeTypes) && query.nodeTypes.length > 0) {
        const typeSet = new Set(query.nodeTypes);
        filteredNodes = filteredNodes.filter((node) => typeSet.has(node.type));
    }
    if (Array.isArray(query?.nodeIds) && query.nodeIds.length > 0) {
        const idSet = new Set(query.nodeIds);
        filteredNodes = filteredNodes.filter((node) => idSet.has(node.id));
    }

    let connections = state.connections || [];
    if (query?.nodeTypes?.length || query?.nodeIds?.length) {
        const idSet = new Set(filteredNodes.map((n) => n.id));
        connections = connections.filter((c) => idSet.has(c.fromNodeId) && idSet.has(c.toNodeId));
    }

    return {
        ...state,
        summary,
        connections,
        nodes: filteredNodes.map(compactNode),
    };
}

/** 压缩单个画布节点的元数据内容，过滤大图 data URL 并截断超长文本。 */
export function compactNode(node: CanvasNode) {
    const rawMeta = node.metadata || {};
    const metadata: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(rawMeta)) {
        // 过滤大图 Base64 Data URL，避免撑爆 Agent 上下文 tokens
        if (typeof value === "string") {
            if (value.startsWith("data:image/") || value.length > 2000) {
                continue;
            }
            if (key === "content" && value.length > 240) {
                metadata[key] = `${value.slice(0, 120)}...`;
                continue;
            }
            if (key === "prompt" && value.length > 300) {
                metadata[key] = `${value.slice(0, 240)}...`;
                continue;
            }
        }
        metadata[key] = value;
    }

    return {
        id: node.id,
        type: node.type,
        title: node.title,
        position: node.position,
        width: node.width,
        height: node.height,
        metadata,
    };
}

/** 计算新节点在当前画布右侧的默认横坐标。 */
export function nextCanvasX(state: CanvasSnapshot | null) {
    const nodes = state?.nodes || [];
    return nodes.length ? Math.max(...nodes.map((node) => node.position.x + node.width)) + 80 : 0;
}
