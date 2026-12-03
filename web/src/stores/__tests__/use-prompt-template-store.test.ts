import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTemplates, flushPromptTemplates, retryPromptTemplateHydration, retryPromptTemplatePersist, usePromptTemplateStore } from "../use-prompt-template-store";

const { readRecord, writeRecord } = vi.hoisted(() => ({
    readRecord: vi.fn<() => Promise<string | null>>().mockResolvedValue(null),
    writeRecord: vi.fn<(name: string, value: string) => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock("@/lib/workspace-state", () => ({
    workspaceRecordStorage: {
        getItem: readRecord,
        setItem: writeRecord,
        removeItem: vi.fn().mockResolvedValue(undefined),
    },
}));

describe("usePromptTemplateStore", () => {
    beforeEach(async () => {
        readRecord.mockReset().mockResolvedValue(null);
        writeRecord.mockReset().mockResolvedValue(undefined);
        usePromptTemplateStore.setState({ hydrated: false, hydrationError: null, persistError: null, initialized: false, templates: [] });
        await usePromptTemplateStore.persist.rehydrate();
        writeRecord.mockClear();
    });

    it("creates the three default presets only when never initialized on disk", () => {
        expect(createDefaultTemplates().map(({ type, title }) => ({ type, title }))).toEqual([
            { type: "video", title: "图生视频" },
            { type: "image", title: "人物资产图生图" },
            { type: "image", title: "人物资产文生图" },
        ]);
        expect(usePromptTemplateStore.getState().templates).toHaveLength(3);
    });

    it("preserves an intentionally emptied list across restarts without refilling defaults", async () => {
        const ids = usePromptTemplateStore.getState().templates.map((t) => t.id);
        for (const id of ids) usePromptTemplateStore.getState().removeTemplate(id);
        await flushPromptTemplates();
        expect(usePromptTemplateStore.getState().templates).toEqual([]);
        const savedPayload = writeRecord.mock.lastCall?.[1] as string;
        expect(JSON.parse(savedPayload).state).toMatchObject({ templates: [], initialized: true });

        readRecord.mockResolvedValueOnce(savedPayload);
        await usePromptTemplateStore.persist.rehydrate();
        expect(usePromptTemplateStore.getState().templates).toEqual([]);

        // Legacy empty persisted record without initialized flag is also treated as intentionally empty.
        readRecord.mockResolvedValueOnce(JSON.stringify({ state: { templates: [] }, version: 0 }));
        await usePromptTemplateStore.persist.rehydrate();
        expect(usePromptTemplateStore.getState().templates).toEqual([]);
    });

    it("blocks mutations on hydration failure and exposes persistError with retry", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            readRecord.mockRejectedValueOnce(new Error("Gateway offline"));
            await usePromptTemplateStore.persist.rehydrate();
            expect(usePromptTemplateStore.getState()).toMatchObject({ hydrated: false, hydrationError: expect.any(Error) });
            expect(() => usePromptTemplateStore.getState().addTemplate({ type: "image", title: "Blocked", prompt: "test" })).toThrow();
            expect(writeRecord).not.toHaveBeenCalled();

            readRecord.mockResolvedValueOnce(null);
            await retryPromptTemplateHydration();
            expect(usePromptTemplateStore.getState()).toMatchObject({ hydrated: true, hydrationError: null });

            const saveError = new Error("Disk full");
            writeRecord.mockRejectedValueOnce(saveError);
            usePromptTemplateStore.getState().addTemplate({ type: "image", title: "Pending", prompt: "test" });
            await expect(flushPromptTemplates()).rejects.toThrow(saveError);
            expect(usePromptTemplateStore.getState().persistError).toBe(saveError);

            writeRecord.mockResolvedValueOnce(undefined);
            await expect(retryPromptTemplatePersist()).resolves.toBeUndefined();
            expect(usePromptTemplateStore.getState().persistError).toBeNull();
        } finally {
            log.mockRestore();
        }
    });

    it("warns before leaving while a template save is still in flight", async () => {
        const pending = Promise.withResolvers<void>();
        writeRecord.mockReturnValueOnce(pending.promise);
        usePromptTemplateStore.getState().addTemplate({ type: "image", title: "Pending", prompt: "test" });
        const before = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(before);
        expect(before.defaultPrevented).toBe(true);
        pending.resolve();
        await flushPromptTemplates();
        const after = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });

    it("can add, update, remove, and reset templates", async () => {
        const newTpl = usePromptTemplateStore.getState().addTemplate({
            type: "image",
            title: "Test Image Preset",
            prompt: "A beautiful scenery, 8k",
            tags: ["test", "landscape"],
        });

        expect(newTpl.id).toBeDefined();
        expect(usePromptTemplateStore.getState().templates.find((t) => t.id === newTpl.id)?.title).toBe("Test Image Preset");

        usePromptTemplateStore.getState().updateTemplate(newTpl.id, {
            title: "New Title",
            prompt: "Updated prompt",
        });
        expect(usePromptTemplateStore.getState().templates.find((t) => t.id === newTpl.id)).toMatchObject({
            title: "New Title",
            prompt: "Updated prompt",
        });

        usePromptTemplateStore.getState().removeTemplate(newTpl.id);
        expect(usePromptTemplateStore.getState().templates.some((t) => t.id === newTpl.id)).toBe(false);

        usePromptTemplateStore.getState().resetToDefaults();
        expect(usePromptTemplateStore.getState().templates.map(({ type, title, prompt, tags }) => ({ type, title, prompt, tags }))).toEqual(createDefaultTemplates().map(({ type, title, prompt, tags }) => ({ type, title, prompt, tags })));
        await flushPromptTemplates();
    });
});
