import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPendingCanvasPersist, retryCanvasHydration, useCanvasStore } from "../use-canvas-store";

const { getItem, setItem } = vi.hoisted(() => ({
    getItem: vi.fn<(key: string) => Promise<string | null>>().mockResolvedValue(null),
    setItem: vi.fn<(key: string, value: string) => Promise<void>>().mockResolvedValue(undefined),
}));
vi.mock("@/lib/localforage-storage", () => ({
    canvasIndexedDbStorage: {
        getItem,
        updateItem: async (key: string, update: (current: string | null) => string) => setItem(key, update(await getItem(key))),
        removeItem: async () => {},
    },
}));

describe("useCanvasStore", () => {
    beforeEach(async () => {
        await flushPendingCanvasPersist();
        useCanvasStore.setState({ projects: [], deletedProjects: [] });
        await flushPendingCanvasPersist();
        setItem.mockClear();
    });

    it("exposes storage read failures without persisting empty data and recovers on retry", async () => {
        const error = new Error("IndexedDB temporarily unavailable");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const id = useCanvasStore.getState().createProject("Existing canvas");
            await flushPendingCanvasPersist();
            const persisted = setItem.mock.lastCall![1];
            setItem.mockClear();
            getItem.mockRejectedValueOnce(error).mockResolvedValueOnce(persisted);
            useCanvasStore.setState({ hydrated: false });

            await useCanvasStore.persist.rehydrate();
            expect(useCanvasStore.getState()).toMatchObject({ hydrated: false, hydrationError: error });
            expect(setItem).not.toHaveBeenCalled();

            await retryCanvasHydration();
            expect(useCanvasStore.getState()).toMatchObject({ hydrated: true, hydrationError: null });
            expect(useCanvasStore.getState().openProject(id)?.title).toBe("Existing canvas");
        } finally {
            log.mockRestore();
        }
    });

    it("retains the newest project snapshot for an explicit retry when IndexedDB rejects a write", async () => {
        const error = new Error("quota exceeded");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            setItem.mockRejectedValueOnce(error);
            const id = useCanvasStore.getState().createProject("Pending canvas");
            await expect(flushPendingCanvasPersist()).rejects.toThrow(error);
            expect(useCanvasStore.getState().persistError).toBe(error);
            const write = Promise.withResolvers<void>();
            setItem.mockReturnValueOnce(write.promise);
            useCanvasStore.getState().renameProject(id, "Edited while unsaved");
            const retry = flushPendingCanvasPersist();
            expect(useCanvasStore.getState().persistError).toBe(error);
            write.resolve();
            await expect(retry).resolves.toBeUndefined();
            expect(useCanvasStore.getState().persistError).toBeNull();
            expect(setItem).toHaveBeenCalledTimes(2);
            expect(JSON.parse(setItem.mock.lastCall![1]).state.projects[0]).toMatchObject({ id, title: "Edited while unsaved" });
            expect(log).toHaveBeenCalledWith("Failed to persist canvas projects", error);
        } finally {
            log.mockRestore();
        }
    });

    it("merges local edits with a newer shared snapshot without reviving a deleted canvas", async () => {
        const first = useCanvasStore.getState().createProject("First");
        const second = useCanvasStore.getState().createProject("Second");
        const deleted = useCanvasStore.getState().createProject("Deleted in another tab");
        await flushPendingCanvasPersist();
        const local = useCanvasStore.getState();
        getItem.mockResolvedValueOnce(
            JSON.stringify({
                state: {
                    projects: local.projects.filter(({ id }) => id !== deleted).map((project) => (project.id === second ? { ...project, title: "Edited in the other tab" } : project)),
                    deletedProjects: [{ id: deleted, deletedAt: new Date().toISOString() }],
                },
            }),
        );
        local.renameProject(first, "Edited here");
        local.renameProject(deleted, "Stale rename");
        await flushPendingCanvasPersist();
        const saved = JSON.parse(setItem.mock.lastCall![1]).state;
        expect(saved.projects).toHaveLength(2);
        expect(saved.projects).toEqual(expect.arrayContaining([expect.objectContaining({ id: first, title: "Edited here" }), expect.objectContaining({ id: second, title: "Edited in the other tab" })]));
        expect(saved.deletedProjects).toEqual([expect.objectContaining({ id: deleted })]);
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
