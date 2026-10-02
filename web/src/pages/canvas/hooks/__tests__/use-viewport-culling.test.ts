import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { calculateDynamicWorldPadding, calculateViewportBounds, isNodeVisible, useCanvasViewportCulling } from "../use-viewport-culling";
import { createMockNode, createMockConnection, createMockViewport } from "../../../../test/helpers";
import { CanvasNodeType } from "../../../../types/canvas";

describe("use-viewport-culling", () => {
    describe("calculateDynamicWorldPadding", () => {
        it("computes baseline padding at 1.0 scale", () => {
            const padding = calculateDynamicWorldPadding(1000, 800, 1.0, 250);
            expect(padding).toBeGreaterThanOrEqual(250);
            expect(padding).toBeLessThanOrEqual(450);
        });

        it("increases world buffer when zoomed out to prevent pop-in during pan", () => {
            const paddingZoomedIn = calculateDynamicWorldPadding(1000, 800, 1.0, 250);
            const paddingZoomedOut = calculateDynamicWorldPadding(1000, 800, 0.4, 250);
            expect(paddingZoomedOut).toBeGreaterThan(paddingZoomedIn);
        });

        it("caps world buffer at extreme zoom-out to avoid retaining too many nodes", () => {
            const paddingExtreme = calculateDynamicWorldPadding(1920, 1080, 0.05, 250);
            expect(paddingExtreme).toBeLessThanOrEqual(1200);
        });
    });

    describe("calculateViewportBounds", () => {
        it("calculates accurate world coordinate bounds with scale = 1", () => {
            const viewport = createMockViewport({ x: 0, y: 0, k: 1 });
            const bounds = calculateViewportBounds(viewport, 1000, 600, 100, false);
            expect(bounds.minX).toBe(-100);
            expect(bounds.maxX).toBe(1100);
            expect(bounds.minY).toBe(-100);
            expect(bounds.maxY).toBe(700);
        });

        it("accounts for pan offset correctly", () => {
            const viewport = createMockViewport({ x: -200, y: -100, k: 1 });
            const bounds = calculateViewportBounds(viewport, 1000, 600, 50, false);
            expect(bounds.minX).toBe(150);
            expect(bounds.maxX).toBe(1250);
            expect(bounds.minY).toBe(50);
            expect(bounds.maxY).toBe(750);
        });
    });

    describe("isNodeVisible", () => {
        const bounds = { minX: 0, maxX: 1000, minY: 0, maxY: 1000 };

        it("returns true when node is fully inside viewport", () => {
            const node = createMockNode({ position: { x: 100, y: 100 }, width: 200, height: 100 });
            expect(isNodeVisible(node, bounds)).toBe(true);
        });

        it("returns true when node partially intersects viewport boundaries", () => {
            const node = createMockNode({ position: { x: -50, y: 100 }, width: 100, height: 100 });
            expect(isNodeVisible(node, bounds)).toBe(true);
        });

        it("returns false when node is completely outside viewport", () => {
            const node = createMockNode({ position: { x: 1200, y: 1200 }, width: 200, height: 100 });
            expect(isNodeVisible(node, bounds)).toBe(false);
        });
    });

    describe("useCanvasViewportCulling hook", () => {
        const visibleNode = createMockNode({
            id: "node-in",
            type: CanvasNodeType.Text,
            position: { x: 100, y: 100 },
            width: 200,
            height: 100,
        });
        const offscreenNode = createMockNode({
            id: "node-out",
            type: CanvasNodeType.Text,
            position: { x: 5000, y: 5000 },
            width: 200,
            height: 100,
        });
        const connection = createMockConnection({
            id: "conn-1",
            fromNodeId: "node-in",
            toNodeId: "node-out",
        });

        it("culls offscreen nodes while preserving visible nodes", () => {
            const { result } = renderHook(() =>
                useCanvasViewportCulling({
                    nodes: [visibleNode, offscreenNode],
                    connections: [connection],
                    viewport: createMockViewport({ x: 0, y: 0, k: 1 }),
                    fallbackSize: { width: 1000, height: 800 },
                    padding: 100,
                    dynamicPadding: false,
                }),
            );

            expect(result.current.visibleNodes.map((n) => n.id)).toEqual(["node-in"]);
            expect(result.current.nodeById.size).toBe(2);
        });

        it("returns all nodes and connections when enabled is false", () => {
            const { result } = renderHook(() =>
                useCanvasViewportCulling({
                    nodes: [visibleNode, offscreenNode],
                    connections: [connection],
                    viewport: createMockViewport({ x: 0, y: 0, k: 1 }),
                    fallbackSize: { width: 1000, height: 800 },
                    enabled: false,
                }),
            );

            expect(result.current.visibleNodes.length).toBe(2);
            expect(result.current.visibleConnections.length).toBe(1);
        });
    });
});
