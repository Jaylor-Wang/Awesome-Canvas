import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStorageError } from "@/services/workspace-storage";
import { flushPendingCanvasPersist, hasPendingCanvasWrite, overwriteConflictProject, reloadConflictProject, retryCanvasHydration, useCanvasStore, type CanvasProject } from "../use-canvas-store";

const { getItem, readProject, saveProject, deleteProjects, canKeepaliveProject, canKeepaliveDeletions, getLoadErrors } = vi.hoisted(() => ({
    getItem: vi.fn<(key: string, options?: { syncRevisions?: boolean }) => Promise<string | null>>().mockResolvedValue(null),
    readProject: vi.fn<(id: string) => Promise<CanvasProject | null>>().mockResolvedValue(null),
    saveProject: vi.fn<(project: CanvasProject, options?: { keepalive?: boolean; force?: boolean }) => Promise<void>>().mockResolvedValue(undefined),
    deleteProjects: vi.fn<(deletions: Array<{ id: string; deletedAt: string }>, options?: { keepalive?: boolean }) => Promise<void>>().mockResolvedValue(undefined),
    canKeepaliveProject: vi.fn<(project: CanvasProject) => boolean>().mockReturnValue(true),
    canKeepaliveDeletions: vi.fn<() => boolean>().mockReturnValue(true),
    getLoadErrors: vi.fn<() => Array<{ id: string; status: number; error: string }>>().mockReturnValue([]),
}));

vi.mock("@/lib/workspace-state", () => ({
    workspaceCanvasStorage: {
        getItem,
        readProject,
        saveProject,
        deleteProjects,
        canKeepaliveProject,
        canKeepaliveDeletions,
        getLoadErrors,
        removeItem: async () => {},
    },
}));

describe("useCanvasStore", () => {
    beforeEach(async () => {
        await flushPendingCanvasPersist().catch(() => undefined);
        useCanvasStore.setState({
            hydrated: true,
            hydrationError: null,
            persistError: null,
            loadErrors: [],
            conflictProjectIds: [],
            multiTabConflictProjectIds: [],
            projects: [],
            deletedProjects: [],
        });
        await flushPendingCanvasPersist().catch(() => undefined);
        saveProject.mockReset().mockResolvedValue(undefined);
        deleteProjects.mockReset().mockResolvedValue(undefined);
        readProject.mockReset().mockResolvedValue(null);
        canKeepaliveProject.mockReset().mockReturnValue(true);
        canKeepaliveDeletions.mockReset().mockReturnValue(true);
        getLoadErrors.mockReset().mockReturnValue([]);
    });

    it("exposes storage read failures without persisting empty data and recovers on retry", async () => {
        const error = new Error("Workspace temporarily unavailable");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const id = useCanvasStore.getState().createProject("Existing canvas");
            await flushPendingCanvasPersist();
            const persistedProject = saveProject.mock.lastCall![0];
            saveProject.mockClear();
            getItem.mockRejectedValueOnce(error).mockResolvedValueOnce(JSON.stringify({ state: { projects: [persistedProject], deletedProjects: [] }, version: 0 }));
            getLoadErrors.mockReturnValueOnce([{ id: "broken-proj", status: 409, error: "Invalid workspace file" }]);
            useCanvasStore.setState({ hydrated: false });

            await useCanvasStore.persist.rehydrate();
            expect(useCanvasStore.getState()).toMatchObject({ hydrated: false, hydrationError: error });
            expect(saveProject).not.toHaveBeenCalled();

            await retryCanvasHydration();
            expect(useCanvasStore.getState()).toMatchObject({
                hydrated: true,
                hydrationError: null,
                loadErrors: [{ id: "broken-proj", status: 409, error: "Invalid workspace file" }],
            });
            expect(useCanvasStore.getState().openProject(id)?.title).toBe("Existing canvas");
        } finally {
            log.mockRestore();
        }
    });

    it("retains the newest project snapshot for an explicit retry when the workspace rejects a write", async () => {
        const error = new Error("quota exceeded");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            saveProject.mockRejectedValueOnce(error);
            const id = useCanvasStore.getState().createProject("Pending canvas");
            await expect(flushPendingCanvasPersist()).rejects.toThrow(error);
            expect(useCanvasStore.getState().persistError).toBe(error);
            const write = Promise.withResolvers<void>();
            saveProject.mockReturnValueOnce(write.promise);
            useCanvasStore.getState().renameProject(id, "Edited while unsaved");
            const retry = flushPendingCanvasPersist();
            expect(useCanvasStore.getState().persistError).toBe(error);
            write.resolve();
            await expect(retry).resolves.toBeUndefined();
            expect(useCanvasStore.getState().persistError).toBeNull();
            expect(saveProject).toHaveBeenCalledTimes(2);
            expect(saveProject.mock.lastCall?.[0]).toMatchObject({ id, title: "Edited while unsaved" });
            expect(log).toHaveBeenCalledWith("Failed to persist canvas projects", error);
        } finally {
            log.mockRestore();
        }
    });

    it("saves only the modified project and sends deletions independently", async () => {
        const first = useCanvasStore.getState().createProject("First");
        const second = useCanvasStore.getState().createProject("Second");
        const deleted = useCanvasStore.getState().createProject("To delete");
        await flushPendingCanvasPersist();
        saveProject.mockClear();
        deleteProjects.mockClear();

        useCanvasStore.getState().renameProject(first, "Edited here");
        await flushPendingCanvasPersist();
        expect(saveProject).toHaveBeenCalledTimes(1);
        expect(saveProject.mock.calls[0]?.[0]).toMatchObject({ id: first, title: "Edited here" });
        expect(saveProject.mock.calls[0]?.[0].id).not.toBe(second);

        saveProject.mockClear();
        useCanvasStore.getState().deleteProjects([deleted]);
        await flushPendingCanvasPersist();
        expect(saveProject).not.toHaveBeenCalled();
        expect(deleteProjects).toHaveBeenCalledTimes(1);
        expect(deleteProjects.mock.calls[0]?.[0]).toEqual([expect.objectContaining({ id: deleted })]);
    });

    it("pauses on 409 conflict without overwriting and supports reload or explicit force overwrite", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const id = useCanvasStore.getState().createProject("Shared project");
            await flushPendingCanvasPersist();
            saveProject.mockClear();

            const conflict = new WorkspaceStorageError(409, "Project changed in another window. Retry saving.", "PROJECT_CONFLICT");
            saveProject.mockRejectedValueOnce(conflict);
            useCanvasStore.getState().renameProject(id, "Local conflicting title");
            await expect(flushPendingCanvasPersist()).rejects.toThrow(conflict);
            expect(useCanvasStore.getState().conflictProjectIds).toEqual([id]);

            // Further edits on the conflicted project must pause auto-save until explicitly resolved,
            // while edits on another healthy project still save normally.
            saveProject.mockClear();
            const otherId = useCanvasStore.getState().createProject("Other healthy project");
            useCanvasStore.getState().renameProject(id, "Another edit while conflicted");
            await flushPendingCanvasPersist();
            expect(saveProject).toHaveBeenCalledTimes(1);
            expect(saveProject.mock.calls[0]?.[0]).toMatchObject({ id: otherId });
            expect(useCanvasStore.getState().conflictProjectIds).toEqual([id]);

            // Reload latest discards conflicting local draft without writing back.
            const remoteVersion: CanvasProject = {
                ...useCanvasStore.getState().openProject(id)!,
                title: "Remote winner title",
            };
            readProject.mockResolvedValueOnce(remoteVersion);
            saveProject.mockClear();
            await reloadConflictProject(id);
            expect(useCanvasStore.getState().openProject(id)?.title).toBe("Remote winner title");
            expect(useCanvasStore.getState().conflictProjectIds).toEqual([]);
            expect(useCanvasStore.getState().persistError).toBeNull();
            expect(saveProject).not.toHaveBeenCalled();

            // Explicit force overwrite sends { force: true }.
            saveProject.mockRejectedValueOnce(conflict);
            useCanvasStore.getState().renameProject(id, "Force my version");
            await expect(flushPendingCanvasPersist()).rejects.toThrow(conflict);
            saveProject.mockResolvedValueOnce(undefined);
            await overwriteConflictProject(id);
            expect(saveProject).toHaveBeenLastCalledWith(expect.objectContaining({ id, title: "Force my version" }), { force: true });
            expect(useCanvasStore.getState().conflictProjectIds).toEqual([]);
            expect(useCanvasStore.getState().persistError).toBeNull();
        } finally {
            log.mockRestore();
        }
    });

    it("retains the local draft if reloading a conflict fails", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const id = useCanvasStore.getState().createProject("Shared project");
            await flushPendingCanvasPersist();
            saveProject.mockRejectedValueOnce(new WorkspaceStorageError(409, "Changed elsewhere", "PROJECT_CONFLICT"));
            useCanvasStore.getState().renameProject(id, "Unsaved draft");
            await expect(flushPendingCanvasPersist()).rejects.toThrow("Changed elsewhere");
            readProject.mockRejectedValueOnce(new Error("Read failed"));
            await expect(reloadConflictProject(id)).rejects.toThrow("Read failed");
            expect(hasPendingCanvasWrite(id)).toBe(true);
            expect(useCanvasStore.getState().openProject(id)?.title).toBe("Unsaved draft");
            await overwriteConflictProject(id);
            expect(saveProject).toHaveBeenLastCalledWith(expect.objectContaining({ id, title: "Unsaved draft" }), { force: true });
        } finally {
            log.mockRestore();
        }
    });

    it("tracks in-flight project writes so opening a newly created project does not race with GET", async () => {
        const write = Promise.withResolvers<void>();
        saveProject.mockReturnValueOnce(write.promise);
        const id = useCanvasStore.getState().createProject("In-flight project");
        expect(hasPendingCanvasWrite(id)).toBe(true);
        const flushing = flushPendingCanvasPersist();
        expect(hasPendingCanvasWrite(id)).toBe(true);
        write.resolve();
        await flushing;
        expect(hasPendingCanvasWrite(id)).toBe(false);
    });

    it("uses keepalive on pagehide/beforeunload and blocks unload only when keepalive cannot cover pending changes", async () => {
        const id = useCanvasStore.getState().createProject("Unload test");
        await flushPendingCanvasPersist();
        saveProject.mockClear();

        useCanvasStore.getState().renameProject(id, "Keepalive edit");
        const safeEvent = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(safeEvent);
        expect(safeEvent.defaultPrevented).toBe(false);
        expect(saveProject).toHaveBeenCalledWith(expect.objectContaining({ id, title: "Keepalive edit" }), { keepalive: true });
        await flushPendingCanvasPersist();
        saveProject.mockClear();

        canKeepaliveProject.mockReturnValueOnce(false);
        useCanvasStore.getState().renameProject(id, "Too large for keepalive");
        const unsafeEvent = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(unsafeEvent);
        expect(unsafeEvent.defaultPrevented).toBe(true);
        await flushPendingCanvasPersist();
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
