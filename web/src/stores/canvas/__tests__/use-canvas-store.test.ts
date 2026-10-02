import { beforeEach, describe, expect, it } from "vitest";
import { useCanvasStore } from "../use-canvas-store";

describe("useCanvasStore", () => {
    beforeEach(() => {
        useCanvasStore.setState({ projects: [], deletedProjects: [] });
    });

    it("can create a new project with defaults", () => {
        const id = useCanvasStore.getState().createProject("My Test Canvas");
        expect(id).toBeDefined();

        const project = useCanvasStore.getState().openProject(id);
        expect(project).toBeDefined();
        expect(project?.title).toBe("My Test Canvas");
        expect(project?.nodes).toEqual([]);
        expect(project?.connections).toEqual([]);
        expect(project?.viewport).toEqual({ x: 0, y: 0, k: 1 });
    });

    it("can import a project and generate a new ID", () => {
        const originalId = "imported-legacy-id";
        const importedId = useCanvasStore.getState().importProject({
            id: originalId,
            title: "Imported Workflow",
            nodes: [
                {
                    id: "node-1",
                    type: "text",
                    title: "Prompt",
                    position: { x: 50, y: 50 },
                    width: 200,
                    height: 100,
                },
            ],
            connections: [],
            chatSessions: [],
            activeChatId: null,
            backgroundMode: "lines",
            showImageInfo: false,
            viewport: { x: 100, y: 100, k: 0.8 },
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
        });

        expect(importedId).not.toBe(originalId);
        const project = useCanvasStore.getState().openProject(importedId);
        expect(project).toBeDefined();
        expect(project?.title).toBe("Imported Workflow");
        expect(project?.nodes.length).toBe(1);
        expect(project?.viewport.k).toBe(0.8);
    });

    it("can rename a project, trimming whitespace and ignoring blank inputs", () => {
        const id = useCanvasStore.getState().createProject("Initial Name");

        useCanvasStore.getState().renameProject(id, "  Updated Title  ");
        expect(useCanvasStore.getState().openProject(id)?.title).toBe("Updated Title");

        // Blank rename should keep current title
        useCanvasStore.getState().renameProject(id, "   ");
        expect(useCanvasStore.getState().openProject(id)?.title).toBe("Updated Title");
    });

    it("updates project with shallow diff detection", () => {
        const id = useCanvasStore.getState().createProject("Diff Project");
        const before = useCanvasStore.getState().openProject(id);
        const beforeUpdatedAt = before?.updatedAt;

        // Update with same backgroundMode (no diff)
        useCanvasStore.getState().updateProject(id, { backgroundMode: "lines" });
        const afterNoDiff = useCanvasStore.getState().openProject(id);
        expect(afterNoDiff?.updatedAt).toBe(beforeUpdatedAt);

        // Update with change
        useCanvasStore.getState().updateProject(id, { backgroundMode: "dots" });
        const afterDiff = useCanvasStore.getState().openProject(id);
        expect(afterDiff?.backgroundMode).toBe("dots");
    });

    it("can soft delete projects and move to deletedProjects archive", () => {
        const id1 = useCanvasStore.getState().createProject("Project 1");
        const id2 = useCanvasStore.getState().createProject("Project 2");

        expect(useCanvasStore.getState().projects.length).toBe(2);

        useCanvasStore.getState().deleteProjects([id1]);

        const state = useCanvasStore.getState();
        expect(state.projects.map((p) => p.id)).toEqual([id2]);
        expect(state.deletedProjects.some((dp) => dp.id === id1)).toBe(true);
    });
});
