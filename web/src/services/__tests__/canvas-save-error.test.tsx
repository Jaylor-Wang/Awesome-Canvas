import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CanvasSaveError } from "@/components/canvas/canvas-storage-error";
import { WorkspaceStorageError } from "@/services/workspace-storage";
import { flushPendingCanvasPersist, useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import i18n from "@/i18n";

const { write, readProject } = vi.hoisted(() => ({
    write: vi.fn<(project: CanvasProject, options?: { keepalive?: boolean; force?: boolean }) => Promise<void>>(),
    readProject: vi.fn<(id: string) => Promise<CanvasProject | null>>(),
}));
vi.mock("@/lib/workspace-state", () => ({
    workspaceCanvasStorage: {
        getItem: async () => null,
        readProject,
        saveProject: write,
        deleteProjects: vi.fn().mockResolvedValue(undefined),
        canKeepaliveProject: () => true,
        canKeepaliveDeletions: () => true,
        getLoadErrors: () => [],
    },
}));

beforeEach(async () => {
    write.mockReset().mockResolvedValue(undefined);
    readProject.mockReset().mockResolvedValue(null);
    await useCanvasStore.persist.rehydrate();
    useCanvasStore.setState({ projects: [], deletedProjects: [], persistError: null, conflictProjectIds: [] });
    await flushPendingCanvasPersist().catch(() => undefined);
    write.mockClear();
});

it("keeps the unsaved alert until retry commits the pending canvas changes", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
        render(<CanvasSaveError />);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        write.mockRejectedValueOnce(new Error("Disk unavailable"));
        await act(async () => {
            useCanvasStore.getState().createProject("Pending canvas");
            await expect(flushPendingCanvasPersist()).rejects.toThrow("Disk unavailable");
        });
        expect(screen.getByRole("alert")).toHaveTextContent(i18n.t("canvas.storageSaveFailed"));

        write.mockRejectedValueOnce(new Error("Still unavailable"));
        await act(async () => fireEvent.click(screen.getByRole("button", { name: i18n.t("canvas.retryStorageSave") })));
        expect(screen.getByRole("alert")).toBeInTheDocument();

        const transaction = Promise.withResolvers<void>();
        write.mockReturnValueOnce(transaction.promise);
        fireEvent.click(screen.getByRole("button", { name: i18n.t("canvas.retryStorageSave") }));
        expect(screen.getByRole("alert")).toBeInTheDocument();
        await act(async () => transaction.resolve());
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(write).toHaveBeenCalledTimes(3);
    } finally {
        log.mockRestore();
    }
});

it("surfaces conflict actions on 409 and resolves when reloading latest", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
        const id = useCanvasStore.getState().createProject("Shared canvas");
        await flushPendingCanvasPersist();
        write.mockClear();

        const { rerender } = render(<CanvasSaveError projectId={id} />);
        write.mockRejectedValueOnce(new WorkspaceStorageError(409, "Project changed in another window", "PROJECT_CONFLICT"));
        await act(async () => {
            useCanvasStore.getState().renameProject(id, "Local edit");
            await expect(flushPendingCanvasPersist()).rejects.toThrow("Project changed in another window");
        });

        expect(screen.getByRole("alert")).toHaveTextContent(i18n.t("canvas.storageConflict"));
        rerender(<CanvasSaveError projectId="unrelated-project" />);
        expect(screen.queryByRole("button", { name: i18n.t("canvas.overwriteSave") })).not.toBeInTheDocument();
        rerender(<CanvasSaveError projectId={id} />);
        readProject.mockResolvedValueOnce({ ...useCanvasStore.getState().openProject(id)!, title: "Other tab edit" });
        await act(async () => fireEvent.click(screen.getByRole("button", { name: i18n.t("canvas.reloadLatest") })));
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(useCanvasStore.getState().openProject(id)?.title).toBe("Other tab edit");
    } finally {
        log.mockRestore();
    }
});
