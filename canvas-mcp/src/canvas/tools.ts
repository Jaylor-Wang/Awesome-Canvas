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

/** 压缩画布快照，避免向 Agent 返回过长的节点内容和 Base64 图片。 */
export function compactCanvasState(state: CanvasSnapshot | null) {
    if (!state) {
        throw new Error("[NO_CANVAS] 当前没有已连接画布。请先在浏览器打开 http://localhost:3000 并进入一个画布工程，保持页面开启。然后在 OMP 或 Claude Code CLI 重试。");
    }
    return { ...state, nodes: (state.nodes || []).map(compactNode) };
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
