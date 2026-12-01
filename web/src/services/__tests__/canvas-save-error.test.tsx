import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CanvasSaveError } from "@/components/canvas/canvas-storage-error";
import { flushPendingCanvasPersist, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import i18n from "@/i18n";

const { write } = vi.hoisted(() => ({ write: vi.fn<() => Promise<void>>() }));
vi.mock("@/lib/localforage-storage", () => ({
    canvasIndexedDbStorage: { getItem: async () => null, updateItem: write },
}));

it("keeps the unsaved alert until retry commits the pending canvas changes", async () => {
    await useCanvasStore.persist.rehydrate();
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
