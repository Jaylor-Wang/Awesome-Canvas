import assert from "node:assert/strict";
import test from "node:test";

import { ToolDispatcher } from "./tool-dispatcher.js";

test("ToolDispatcher uses dynamic timeout provider and rejects with configured seconds", async () => {
    let timeoutMs = 40;
    const dispatcher = new ToolDispatcher(() => timeoutMs);

    await assert.rejects(
        () => dispatcher.call("canvas_get_state", {}, "client-1", () => true),
        /\[TIMEOUT\] 工具调用超时 \(0s\)/,
    );
    assert.equal(dispatcher.pendingCount, 0);

    timeoutMs = 1_000;
    const call = dispatcher.call("canvas_get_state", {}, "client-1", (_clientId, payload) => {
        const requestId = (payload as { requestId: string }).requestId;
        queueMicrotask(() => {
            assert.equal(dispatcher.resolveResult("wrong-client", { requestId, result: { ok: false } }), false);
            assert.equal(dispatcher.resolveResult("client-1", { requestId, result: { ok: true } }), true);
            assert.equal(dispatcher.resolveResult("client-1", { requestId, result: { ok: true } }), false);
        });
        return true;
    });

    assert.deepEqual(await call, { ok: true });
    assert.equal(dispatcher.pendingCount, 0);
});

test("ToolDispatcher clears pending requests and timers on client disconnect", async () => {
    const dispatcher = new ToolDispatcher(() => 60_000);
    const call = dispatcher.call("canvas_get_state", {}, "client-1", () => true);
    assert.equal(dispatcher.getClientPendingCount("client-1"), 1);

    dispatcher.clearClient("client-1");
    await assert.rejects(() => call, /\[NO_CANVAS\]/);
    assert.equal(dispatcher.pendingCount, 0);
});
