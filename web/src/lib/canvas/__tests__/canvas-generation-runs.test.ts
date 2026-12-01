import { describe, expect, it, vi } from "vitest";
import { createCanvasGenerationRuns } from "../canvas-generation-runs";

describe("canvas generation lifecycle", () => {
    it("cancels a queued run before it starts when the same node is run again", async () => {
        const runs = createCanvasGenerationRuns();
        const skipped = vi.fn(async () => true);
        const onCancel = vi.fn();
        const queued = runs.run("source", "image", "old", skipped, onCancel, "Canceled", true);
        expect(runs.get("source")?.status).toBe("queued");
        const replacement = runs.run("source", "image", "new", async () => true, onCancel, "Canceled");

        await expect(queued).resolves.toBe(false);
        await expect(replacement).resolves.toBe(true);
        expect(skipped).not.toHaveBeenCalled();
        expect(runs.get("source")).toEqual({ status: "succeeded", kind: "image", prompt: "new" });
    });

    it("shares cancellation across source and output without affecting another run", async () => {
        const runs = createCanvasGenerationRuns();
        const first = Promise.withResolvers<boolean>();
        const second = Promise.withResolvers<boolean>();
        const onCancel = vi.fn();
        const firstWork = vi.fn((_signal: AbortSignal, linkOutput: (id: string) => void) => {
            linkOutput("output");
            return first.promise;
        });
        const active = runs.run("source", "image", "first", firstWork, onCancel, "Canceled");
        const other = runs.run("other", "video", "second", () => second.promise, onCancel, "Canceled");
        expect(runs.get("output")?.status).toBe("running");

        runs.remove(["output"], "Canceled");
        expect(firstWork.mock.calls[0]?.[0].aborted).toBe(true);
        expect(onCancel).toHaveBeenCalledExactlyOnceWith(new Set(["source", "output"]));
        expect(runs.get("source")).toMatchObject({ status: "failed", error: "Canceled" });
        expect(runs.get("output")).toBeUndefined();
        expect(runs.get("other")?.status).toBe("running");
        first.resolve(true);
        second.resolve(true);
        await expect(active).resolves.toBe(false);
        await expect(other).resolves.toBe(true);
        expect(runs.get("source")?.status).toBe("failed");
        expect(runs.get("other")?.status).toBe("succeeded");
    });

    it("discards work and late results when the project is closed", async () => {
        const runs = createCanvasGenerationRuns();
        const pending = Promise.withResolvers<boolean>();
        const work = vi.fn((_signal: AbortSignal) => pending.promise);
        const active = runs.run("source", "video", "prompt", work, vi.fn(), "Canceled");

        runs.clear();
        expect(work.mock.calls[0]?.[0].aborted).toBe(true);
        pending.reject(new Error("Late failure"));
        await expect(active).resolves.toBe(false);
        expect(runs.get("source")).toBeUndefined();
    });
});
