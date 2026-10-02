import { describe, expect, it } from "vitest";
import { buildNodeMentionReferences, getGroupResourceNodes, isCanvasReferenceNode } from "../canvas-resource-references";
import { CanvasNodeType, type CanvasNodeData, type CanvasConnection } from "../../../types/canvas";

describe("canvas-resource-references", () => {
    const textNode: CanvasNodeData = {
        id: "text-1",
        type: CanvasNodeType.Text,
        title: "Style prompt",
        position: { x: 0, y: 0 },
        width: 200,
        height: 100,
        metadata: { content: "Cyberpunk, neon lights" },
    };

    const imageNode: CanvasNodeData = {
        id: "image-1",
        type: CanvasNodeType.Image,
        title: "Reference photo",
        position: { x: 300, y: 0 },
        width: 200,
        height: 200,
        metadata: { content: "data:image/png;base64,abc" },
    };

    const groupNode: CanvasNodeData = {
        id: "group-1",
        type: CanvasNodeType.Group,
        title: "Asset Group",
        position: { x: 0, y: 300 },
        width: 500,
        height: 500,
        metadata: {},
    };

    const childTextNode: CanvasNodeData = {
        id: "child-text",
        type: CanvasNodeType.Text,
        title: "Character bio",
        position: { x: 50, y: 350 },
        width: 150,
        height: 80,
        metadata: { groupId: "group-1", content: "Protagonist" },
    };

    it("identifies resource nodes and non-empty groups as reference nodes", () => {
        const allNodes = [textNode, imageNode, groupNode, childTextNode];

        expect(isCanvasReferenceNode(textNode, allNodes)).toBe(true);
        expect(isCanvasReferenceNode(imageNode, allNodes)).toBe(true);
        expect(isCanvasReferenceNode(groupNode, allNodes)).toBe(true);

        const emptyGroup: CanvasNodeData = {
            id: "empty-group",
            type: CanvasNodeType.Group,
            title: "Empty",
            position: { x: 0, y: 0 },
            width: 100,
            height: 100,
        };
        expect(isCanvasReferenceNode(emptyGroup, [emptyGroup])).toBe(false);
    });

    it("extracts child resource nodes from groups", () => {
        const allNodes = [textNode, imageNode, groupNode, childTextNode];
        const groupMembers = getGroupResourceNodes("group-1", allNodes);

        expect(groupMembers.map((n) => n.id)).toEqual(["child-text"]);
    });

    it("builds mention references from incoming connections", () => {
        const targetNode: CanvasNodeData = {
            id: "gen-image",
            type: CanvasNodeType.Image,
            title: "Generated Result",
            position: { x: 600, y: 0 },
            width: 200,
            height: 200,
        };

        const connections: CanvasConnection[] = [{ id: "conn-1", fromNodeId: "text-1", toNodeId: "gen-image" }];

        const references = buildNodeMentionReferences(targetNode, [textNode, targetNode], connections);
        expect(references.length).toBe(1);
        expect(references[0].nodeId).toBe("text-1");
        expect(references[0].kind).toBe("text");
        expect(references[0].active).toBe(true);
    });
});
