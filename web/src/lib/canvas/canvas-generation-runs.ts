import { createStore } from "zustand/vanilla";
import type { CanvasGenerationMode } from "@/types/canvas";

export type CanvasGenerationStatus = "queued" | "running" | "succeeded" | "failed";
export type CanvasGenerationTask = { status: CanvasGenerationStatus; kind: CanvasGenerationMode; prompt: string; error?: string };

type ActiveRun = Omit<CanvasGenerationTask, "status"> & { status: "queued" | "running"; controller: AbortController; onCancel: (ids: ReadonlySet<string>) => void };
type FinishedRun = Omit<CanvasGenerationTask, "status"> & { status: "succeeded" | "failed" };
type Run = ActiveRun | FinishedRun;
type RunWork = (signal: AbortSignal, linkOutput: (nodeId: string) => void) => Promise<boolean>;

export function createCanvasGenerationRuns() {
    const store = createStore(() => new Map<string, Run>());
    const get = (nodeId: string): CanvasGenerationTask | undefined => store.getState().get(nodeId);
    const isActive = (run?: CanvasGenerationTask) => run?.status === "running" || run?.status === "queued";
    const update = (controller: AbortController, status: "running" | FinishedRun["status"], error?: string) => {
        const affected = new Set<string>();
        const current = store.getState();
        let next: Map<string, Run> | undefined;
        for (const [id, run] of current) {
            if (!("controller" in run) || run.controller !== controller) continue;
            affected.add(id);
            next ??= new Map(current);
            next.set(id, status === "running" ? { ...run, status } : { kind: run.kind, prompt: run.prompt, status, ...(error ? { error } : {}) });
        }
        if (next) store.setState(next, true);
        return affected;
    };
    const cancel = (nodeId: string, reason: string) => {
        const run = store.getState().get(nodeId);
        if (!run || !("controller" in run)) return;
        const affected = update(run.controller, "failed", reason);
        run.controller.abort();
        run.onCancel(affected);
    };
    const run = (nodeId: string, kind: CanvasGenerationMode, prompt: string, work: RunWork, onCancel: ActiveRun["onCancel"], cancelReason: string, queued = false) => {
        cancel(nodeId, cancelReason);
        const controller = new AbortController();
        const { signal } = controller;
        store.setState(new Map(store.getState()).set(nodeId, { kind, prompt, status: queued ? "queued" : "running", controller, onCancel }), true);
        // Source and output nodes refer to the same run until either starts a new one.
        const linkOutput = (outputId: string) => {
            if (outputId === nodeId) return;
            signal.throwIfAborted();
            const current = store.getState();
            const task = current.get(nodeId);
            if (task && "controller" in task && task.controller === controller) store.setState(new Map(current).set(outputId, task), true);
        };
        const execute = async () => {
            if (signal.aborted) return false;
            if (queued) update(controller, "running");
            try {
                const success = await work(signal, linkOutput);
                if (signal.aborted) return false;
                update(controller, success ? "succeeded" : "failed");
                return success;
            } catch (error) {
                if (!signal.aborted) update(controller, "failed", error instanceof Error ? error.message : String(error));
                return false;
            }
        };
        return queued ? Promise.resolve().then(execute) : execute();
    };
    const remove = (nodeIds: Iterable<string>, reason: string) => {
        const removed = Array.from(nodeIds).filter((id) => store.getState().has(id));
        if (!removed.length) return;
        removed.forEach((id) => cancel(id, reason));
        const next = new Map(store.getState());
        removed.forEach((id) => next.delete(id));
        store.setState(next, true);
    };
    const clear = () => {
        for (const task of store.getState().values()) {
            if ("controller" in task) task.controller.abort();
        }
        store.setState(new Map(), true);
    };
    return { store, get, isActive, run, cancel, remove, clear };
}
