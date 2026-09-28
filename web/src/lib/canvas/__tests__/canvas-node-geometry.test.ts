import { describe, it, expect } from "vitest";
import {
  nodeBounds,
  findGroupDropTarget,
  wrapIntoGroup,
  getConnectionPath,
} from "../canvas-node-geometry";
import { CanvasNodeType } from "@/types/canvas";
import { createMockNode } from "@/test/helpers";

describe("canvas-node-geometry", () => {
  describe("nodeBounds", () => {
    it("should calculate bounds for single node", () => {
      const nodes = [
        createMockNode({
          position: { x: 100, y: 200 },
          width: 150,
          height: 100,
        }),
      ];

      const bounds = nodeBounds(nodes);

      expect(bounds).toEqual({
        left: 100,
        top: 200,
        right: 250,
        bottom: 300,
      });
    });

    it("should calculate bounds for multiple nodes", () => {
      const nodes = [
        createMockNode({
          id: "node-1",
          position: { x: 0, y: 0 },
          width: 100,
          height: 100,
        }),
        createMockNode({
          id: "node-2",
          position: { x: 200, y: 200 },
          width: 100,
          height: 100,
        }),
      ];

      const bounds = nodeBounds(nodes);

      expect(bounds).toEqual({
        left: 0,
        top: 0,
        right: 300,
        bottom: 300,
      });
    });
  });

  describe("findGroupDropTarget", () => {
    it("should return null when no group nodes exist", () => {
      const nodes = [
        createMockNode({ id: "node-1", type: "text" }),
        createMockNode({ id: "node-2", type: "text" }),
      ];

      const result = findGroupDropTarget(new Set(["node-1"]), nodes);
      expect(result).toBeNull();
    });

    it("should return group when node center is inside", () => {
      const nodes = [
        createMockNode({
          id: "group-1",
          type: CanvasNodeType.Group,
          position: { x: 0, y: 0 },
          width: 500,
          height: 500,
        }),
        createMockNode({
          id: "node-1",
          type: "text",
          position: { x: 100, y: 100 },
          width: 100,
          height: 100,
        }),
      ];

      const result = findGroupDropTarget(new Set(["node-1"]), nodes);
      expect(result?.id).toBe("group-1");
    });
  });

  describe("wrapIntoGroup", () => {
    it("should create group wrapping selected nodes", () => {
      const nodes = [
        createMockNode({
          id: "node-1",
          position: { x: 0, y: 0 },
          width: 100,
          height: 100,
        }),
        createMockNode({
          id: "node-2",
          position: { x: 200, y: 200 },
          width: 100,
          height: 100,
        }),
      ];

      const result = wrapIntoGroup(new Set(["node-1", "node-2"]), nodes);

      expect(result.groupId).toBeDefined();
      expect(result.nodes.length).toBe(3);

      const group = result.nodes.find((n) => n.id === result.groupId);
      expect(group?.type).toBe(CanvasNodeType.Group);
    });
  });

  describe("getConnectionPath", () => {
    it("should generate bezier path between two points", () => {
      const path = getConnectionPath({ x: 0, y: 50 }, { x: 200, y: 50 });

      expect(path).toContain("M 0 50");
      expect(typeof path).toBe("string");
    });
  });
});
