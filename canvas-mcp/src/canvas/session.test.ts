import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import assert from "node:assert/strict";
import test from "node:test";
import type { WebSocket } from "ws";

import { CanvasSession, McpToolError } from "./session.js";

test("MCP 读取当前激活网页的画布", async (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    const second = connect(session, "second");
    t.after(() => {
        first.close();
        second.close();
    });
    session.updateState(snapshot("canvas-first"), "first");
    session.updateState(snapshot("canvas-second"), "second");

    session.activateClient("first");
    assert.equal(field(await session.callTool("canvas_get_state", {}), "projectId"), "canvas-first");

    session.activateClient("second");
    assert.equal(field(await session.callTool("canvas_get_state", {}), "projectId"), "canvas-second");
});

test("按精确 clientId 读取画布快照，不受当前焦点影响", (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    const second = connect(session, "second");
    t.after(() => {
        first.close();
        second.close();
    });
    session.updateState(snapshot("canvas-first"), "first");
    session.updateState(snapshot("canvas-second"), "second");
    session.activateClient("second");

    assert.equal(field(session.canvasStateForClient("first"), "projectId"), "canvas-first");
    assert.equal(field(session.canvasStateForClient("second"), "projectId"), "canvas-second");
    assert.equal(session.canvasStateForClient("missing"), null);
    first.close();
    assert.equal(session.canvasStateForClient("first"), null);
});

test("画布写操作只发送给当前激活网页", async (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    const second = connect(session, "second");
    t.after(() => {
        first.close();
        second.close();
    });
    session.updateState(snapshot("canvas-first"), "first");
    session.updateState(snapshot("canvas-second"), "second");
    session.activateClient("second");

    const callPromise = session.callTool("canvas_create_text_node", { text: "只写入第二个画布" });
    const call = second.event("tool_call");
    assert.equal(field(call, "name"), "canvas_apply_ops");
    assert.equal(first.event("tool_call"), undefined);

    const requestId = String(field(call, "requestId") || "");
    session.resolveResult("second", { requestId, result: { ok: true } });
    assert.deepEqual(await callPromise, { ok: true });
});

test("未连接画布时返回 [NO_CANVAS] 明确错误提示与自愈建议", async () => {
    const session = new CanvasSession();
    try {
        await session.callTool("canvas_get_state", {});
        assert.fail("should have thrown");
    } catch (err) {
        assert.ok(err instanceof McpToolError);
        assert.equal(err.code, "NO_CANVAS");
        assert.ok(err.suggestion.includes("http://localhost:3000"));
        assert.match(err.message, /\[NO_CANVAS\]/);
        const json = err.toJSON();
        assert.equal(json.code, "NO_CANVAS");
        assert.equal(json.recoverable, true);
    }
});

test("参数格式非法时返回 [INVALID_PARAM] 错误与自愈建议", async () => {
    const session = new CanvasSession();
    try {
        await session.callTool("canvas_resize_node", { id: "n1", width: "not-a-number" });
        assert.fail("should have thrown");
    } catch (err) {
        assert.ok(err instanceof McpToolError);
        assert.equal(err.code, "INVALID_PARAM");
        assert.ok(err.suggestion.includes("schema"));
    }
});

test("相同 revision 的 canvas_get_state 返回 unchanged", async (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    t.after(() => first.close());
    session.updateState(snapshot("canvas-first"), "first");
    session.activateClient("first");
    const firstRead = await session.callTool("canvas_get_state", {});
    const revision = field(firstRead, "revision");
    assert.equal(typeof revision, "number");
    const secondRead = await session.callTool("canvas_get_state", { revision });
    assert.deepEqual(secondRead, { unchanged: true, revision });
});

test("WebSocket activation switches the write target and invalidates the prior canvas revision", async (t) => {
    const session = new CanvasSession();
    const connectSocket = (id: string) => {
        const messages: Array<Record<string, unknown>> = [];
        session.registerWsClient(id, { readyState: 1, send: (data: string) => messages.push(JSON.parse(data)) } as unknown as WebSocket);
        t.after(() => session.unregisterWsClient(id));
        session.handleWsMessage(id, JSON.stringify({ action: "state_sync", snapshot: snapshot(id) }));
        return messages;
    };
    const first = connectSocket("first");
    const second = connectSocket("second");
    const previous = await session.callTool("canvas_get_state", {});
    assert.equal(field(previous, "projectId"), "first");

    session.handleWsMessage("second", JSON.stringify({ action: "activate" }));
    const current = await session.callTool("canvas_get_state", { revision: field(previous, "revision") });
    assert.equal(field(current, "projectId"), "second");
    assert.notEqual(field(current, "revision"), field(previous, "revision"));
    const write = session.callTool("canvas_create_text_node", { text: "Current canvas" });
    assert.equal(first.length, 1);
    const request = second.find(({ action }) => action === "tool_call");
    assert.ok(request);
    session.resolveResult("second", { requestId: String(request.requestId), result: { ok: true } });
    assert.deepEqual(await write, { ok: true });
});

test("canvas_get_state 支持 nodeTypes 投影过滤与 summaryOnly 概览", async (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    t.after(() => first.close());
    const sample = snapshot("canvas-first");
    sample.nodes = [
        { id: "text-1", type: "text", title: "Text 1", position: { x: 0, y: 0 }, width: 200, height: 100, metadata: {} },
        { id: "image-1", type: "image", title: "Image 1", position: { x: 250, y: 0 }, width: 300, height: 200, metadata: { status: "running" } },
        { id: "config-1", type: "config", title: "Config 1", position: { x: 600, y: 0 }, width: 300, height: 200, metadata: {} },
    ];
    session.updateState(sample, "first");
    session.activateClient("first");

    // 1. 验证 summary 生成
    const fullState = (await session.callTool("canvas_get_state", {})) as Record<string, any>;
    assert.equal(fullState.summary.totalNodes, 3);
    assert.equal(fullState.summary.runningCount, 1);

    // 2. 验证 nodeTypes 投影
    const imageOnly = (await session.callTool("canvas_get_state", { nodeTypes: ["image"] })) as Record<string, any>;
    assert.equal(imageOnly.nodes.length, 1);
    assert.equal(imageOnly.nodes[0].id, "image-1");

    // 3. 验证 summaryOnly
    const summaryOnly = (await session.callTool("canvas_get_state", { summaryOnly: true })) as Record<string, any>;
    assert.equal(summaryOnly.nodes, undefined);
    assert.equal(summaryOnly.summary.totalNodes, 3);
});

test("活动网页关闭后自动回退到仍连接的画布", async (t) => {
    const session = new CanvasSession();
    const first = connect(session, "first");
    const second = connect(session, "second");
    t.after(() => {
        first.close();
        second.close();
    });
    session.updateState(snapshot("canvas-first"), "first");
    session.updateState(snapshot("canvas-second"), "second");
    session.activateClient("second");

    second.close();
    assert.equal(field(await session.callTool("canvas_get_state", {}), "projectId"), "canvas-first");
});

test("端到端链路：WebSocket 网关 -> canvas_apply_ops 建文本节点 -> 顶栏 Undo -> postState 回刷", async (t) => {
    const session = new CanvasSession();
    const clientId = "client-e2e";
    const messages: Array<Record<string, unknown>> = [];

    // 模拟前端 WebSocket 客户端
    const fakeWs = {
        readyState: 1, // OPEN
        send(data: string) {
            messages.push(JSON.parse(data));
        },
    };

    session.registerWsClient(clientId, fakeWs as unknown as WebSocket);
    t.after(() => session.unregisterWsClient(clientId));

    // 1. 验证网关连接成功，收到 connected 握手
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.action, "connected");

    // 2. 前端上报初始空画布快照
    const initialSnapshot = {
        projectId: "proj-1",
        title: "Test Project",
        nodes: [],
        connections: [],
        selectedNodeIds: [],
        viewport: { x: 0, y: 0, k: 1 },
    };
    session.handleWsMessage(clientId, JSON.stringify({ action: "state_sync", snapshot: initialSnapshot }));

    // 验证初始状态通过 MCP 读取为空
    const state0 = await session.callTool("canvas_get_state", {});
    assert.equal(field(state0, "projectId"), "proj-1");
    assert.deepEqual(field(state0, "nodes"), []);

    // 3. Agent 发起 tool call: canvas_apply_ops 建文本节点
    const textNodeOp = {
        type: "add_node",
        id: "text-node-1",
        nodeType: "text",
        title: "E2E Text Node",
        position: { x: 120, y: 240 },
        width: 300,
        height: 180,
    };
    const callPromise = session.callTool("canvas_apply_ops", { ops: [textNodeOp] });

    // 验证前端 WS 收到 tool_call 消息
    const toolCallMsg = messages.find((m) => m.action === "tool_call");
    assert.ok(toolCallMsg);
    assert.equal(toolCallMsg.name, "canvas_apply_ops");
    const requestId = String(toolCallMsg.requestId);

    // 4. 模拟前端执行：保存 Undo 快照，生成新画布状态，回传 tool_result 并 state_sync
    const undoSnapshot = initialSnapshot;
    const nodeAdded = {
        id: "text-node-1",
        type: "text",
        title: "E2E Text Node",
        position: { x: 120, y: 240 },
        width: 300,
        height: 180,
    };
    const updatedSnapshot = {
        ...initialSnapshot,
        nodes: [nodeAdded],
        selectedNodeIds: ["text-node-1"],
    };

    // 前端回传工具执行成功
    session.handleWsMessage(
        clientId,
        JSON.stringify({
            action: "tool_result",
            requestId,
            ok: true,
            result: updatedSnapshot,
        }),
    );
    // 前端同步更新后状态到网关
    session.handleWsMessage(
        clientId,
        JSON.stringify({
            action: "state_sync",
            snapshot: updatedSnapshot,
        }),
    );

    // tool call 成功 resolve
    const callResult = await callPromise;
    assert.ok(callResult);

    // 验证 MCP 状态已包含新建的文本节点
    const state1 = await session.callTool("canvas_get_state", {});
    const state1Nodes = field(state1, "nodes") as Array<{ id: string }>;
    assert.equal(state1Nodes.length, 1);
    assert.equal(state1Nodes[0]?.id, "text-node-1");

    // 5. 模拟用户在顶栏点击 Undo：恢复 undoSnapshot，并回刷 postState (state_sync)
    const restoredSnapshot = {
        ...undoSnapshot,
    };
    session.handleWsMessage(
        clientId,
        JSON.stringify({
            action: "state_sync",
            snapshot: restoredSnapshot,
        }),
    );

    // 验证 MCP 状态已正确回刷，文本节点已被撤销移除
    const state2 = await session.callTool("canvas_get_state", {});
    const state2Nodes = field(state2, "nodes") as Array<{ id: string }>;
    assert.equal(state2Nodes.length, 0);
});

/** 创建用于测试的画布 SSE 连接。 */
function connect(session: CanvasSession, clientId: string) {
    const response = new FakeSseResponse();
    session.openEvents(new URL(`http://127.0.0.1/events?clientId=${clientId}`), response as unknown as ServerResponse);
    return response;
}

/** 创建最小画布快照。 */
function snapshot(projectId: string) {
    return { projectId, title: projectId, nodes: [], connections: [], selectedNodeIds: [], viewport: { x: 0, y: 0, k: 1 } };
}

/** 安全读取测试对象字段。 */
function field(value: unknown, key: string) {
    return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

/** 模拟 Node SSE 响应并提供事件读取能力。 */
class FakeSseResponse extends EventEmitter {
    private chunks: string[] = [];

    writeHead() {
        return this;
    }

    write(chunk: string) {
        this.chunks.push(chunk);
        return true;
    }

    event(type: string) {
        return this.events(type)[0];
    }

    events(type: string) {
        return this.chunks.flatMap((chunk) => {
            if (!chunk.startsWith(`event: ${type}\n`)) return [];
            const data = chunk.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
            return data ? [JSON.parse(data) as unknown] : [];
        });
    }

    close() {
        this.emit("close");
    }
}
