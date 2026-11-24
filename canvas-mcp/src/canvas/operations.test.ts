import assert from "node:assert/strict";
import { test } from "node:test";

import { buildCanvasToolRequest } from "./operations.js";
import type { CanvasSnapshot } from "./types.js";

function opsOf(name: Parameters<typeof buildCanvasToolRequest>[0], input: Record<string, unknown>) {
    const request = buildCanvasToolRequest(name, input, null);
    return (request.input as { ops: Array<Record<string, any>> }).ops;
}

test("generation flow reuses referenced nodes when the prompt only mentions them", () => {
    const ops = opsOf("canvas_generate_image", { prompt: "@[node:text-1]", referenceNodeIds: ["text-1"], title: "Flow", autoRun: true });
    const addedTextNodes = ops.filter((op) => op.type === "add_node" && op.nodeType === "text");
    const config = ops.find((op) => op.type === "add_node" && op.nodeType === "config");
    const runs = ops.filter((op) => op.type === "run_generation");
    assert.equal(addedTextNodes.length, 0);
    assert.equal(ops.filter((op) => op.type === "connect_nodes" && op.fromNodeId === "text-1" && String(op.toNodeId).startsWith("config-")).length, 1);
    assert.match(String(config?.metadata?.prompt), /^@\[node:text-1\]$/);
    assert.equal(runs.length, 1);
});

test("generation flow still creates a prompt node for prose prompts", () => {
    const ops = opsOf("canvas_generate_image", { prompt: "a cat on a roof", referenceNodeIds: ["text-1"], autoRun: true });
    assert.equal(ops.filter((op) => op.type === "add_node" && op.nodeType === "text").length, 1);
    const config = ops.find((op) => op.type === "add_node" && op.nodeType === "config");
    assert.match(String(config?.metadata?.prompt), /@\[node:text-/);
});

test("generation flow reuses promptNodeId directly without creating a new text node", () => {
    const ops = opsOf("canvas_create_generation_flow", { promptNodeId: "existing-prompt-1", autoRun: false });
    const addedTextNodes = ops.filter((op) => op.type === "add_node" && op.nodeType === "text");
    const config = ops.find((op) => op.type === "add_node" && op.nodeType === "config");
    assert.equal(addedTextNodes.length, 0);
    assert.ok(config);
    assert.match(String(config?.metadata?.prompt), /@\[node:existing-prompt-1\]/);
    assert.equal(ops.filter((op) => op.type === "connect_nodes" && op.fromNodeId === "existing-prompt-1" && op.toNodeId === config.id).length, 1);
});

test("generation flow attaches role metadata to connections when references are provided", () => {
    const ops = opsOf("canvas_create_generation_flow", {
        prompt: "A hero in anime style",
        references: [
            { nodeId: "char-1", role: "character" },
            { nodeId: "style-1", role: "style" },
        ],
    });
    const config = ops.find((op) => op.type === "add_node" && op.nodeType === "config");
    assert.ok(config);
    const configId = config?.id;
    const charConn = ops.find((op) => op.type === "connect_nodes" && op.fromNodeId === "char-1" && op.toNodeId === configId);
    assert.equal(charConn?.metadata?.role, "character");
    const styleConn = ops.find((op) => op.type === "connect_nodes" && op.fromNodeId === "style-1" && op.toNodeId === configId);
    assert.equal(styleConn?.metadata?.role, "style");
});

test("video generation flow orders first_frame before last_frame and defaults videoMode to frames", () => {
    const ops = opsOf("canvas_create_generation_flow", {
        mode: "video",
        prompt: "Camera pans from start frame to end frame",
        references: [
            { nodeId: "img-end", role: "last_frame" },
            { nodeId: "img-start", role: "first_frame" },
        ],
    });
    const config = ops.find((op) => op.type === "add_node" && op.nodeType === "config");
    assert.ok(config);
    assert.equal(config.metadata.videoMode, "frames");
    const promptText = String(config.metadata.prompt);
    assert.ok(promptText.indexOf("@[node:img-start]") < promptText.indexOf("@[node:img-end]"));

    const startConn = ops.find((op) => op.type === "connect_nodes" && op.fromNodeId === "img-start" && op.toNodeId === config.id);
    const endConn = ops.find((op) => op.type === "connect_nodes" && op.fromNodeId === "img-end" && op.toNodeId === config.id);
    assert.equal(startConn?.metadata?.role, "first_frame");
    assert.equal(endConn?.metadata?.role, "last_frame");
});

test("anchor placement computes correct coordinates based on anchor node", () => {
    const sampleState: CanvasSnapshot = {
        projectId: "proj-1",
        title: "Test",
        revision: 1,
        nodes: [
            { id: "anchor-1", type: "image", title: "Ref Image", position: { x: 100, y: 200 }, width: 300, height: 200, metadata: {} },
        ],
        connections: [],
        viewport: { x: 0, y: 0, k: 1 },
    };

    const rightOps = buildCanvasToolRequest("canvas_create_node", {
        nodeType: "text",
        anchorNodeId: "anchor-1",
        placement: "right",
        width: 200,
        height: 100,
    }, sampleState).input.ops as Array<Record<string, any>>;
    const addedRight = rightOps.find((op) => op.type === "add_node");
    assert.equal(addedRight?.position?.x, 100 + 300 + 40);
    assert.equal(addedRight?.position?.y, 200);

    const bottomOps = buildCanvasToolRequest("canvas_create_node", {
        nodeType: "text",
        anchorNodeId: "anchor-1",
        placement: "bottom",
        width: 200,
        height: 100,
    }, sampleState).input.ops as Array<Record<string, any>>;
    const addedBottom = bottomOps.find((op) => op.type === "add_node");
    assert.equal(addedBottom?.position?.x, 100);
    assert.equal(addedBottom?.position?.y, 200 + 200 + 40);
});
