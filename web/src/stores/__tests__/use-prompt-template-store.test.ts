import { beforeEach, describe, expect, it } from "vitest";
import { createDefaultTemplates, usePromptTemplateStore } from "../use-prompt-template-store";

describe("usePromptTemplateStore", () => {
    beforeEach(() => {
        usePromptTemplateStore.getState().resetToDefaults();
    });

    it("creates the three default presets in sidebar order", () => {
        expect(createDefaultTemplates().map(({ type, title }) => ({ type, title }))).toEqual([
            { type: "video", title: "图生视频" },
            { type: "image", title: "人物资产图生图" },
            { type: "image", title: "人物资产文生图" },
        ]);
    });

    it("can add a custom template", () => {
        const newTpl = usePromptTemplateStore.getState().addTemplate({
            type: "image",
            title: "Test Image Preset",
            prompt: "A beautiful scenery, 8k",
            tags: ["test", "landscape"],
        });

        expect(newTpl.id).toBeDefined();
        const found = usePromptTemplateStore.getState().templates.find((t) => t.id === newTpl.id);
        expect(found).toBeDefined();
        expect(found?.title).toBe("Test Image Preset");
        expect(found?.type).toBe("image");
    });

    it("can update an existing template", () => {
        const newTpl = usePromptTemplateStore.getState().addTemplate({
            type: "video",
            title: "Old Title",
            prompt: "Drone shot",
        });

        usePromptTemplateStore.getState().updateTemplate(newTpl.id, {
            title: "New Title",
            prompt: "Updated prompt",
        });

        const updated = usePromptTemplateStore.getState().templates.find((t) => t.id === newTpl.id);
        expect(updated?.title).toBe("New Title");
        expect(updated?.prompt).toBe("Updated prompt");
    });

    it("can remove a template", () => {
        const newTpl = usePromptTemplateStore.getState().addTemplate({
            type: "image",
            title: "To Be Removed",
            prompt: "delete me",
        });

        usePromptTemplateStore.getState().removeTemplate(newTpl.id);
        const exists = usePromptTemplateStore.getState().templates.some((t) => t.id === newTpl.id);
        expect(exists).toBe(false);
    });

    it("can reset to defaults", () => {
        usePromptTemplateStore.getState().addTemplate({
            type: "image",
            title: "Custom",
            prompt: "custom prompt",
        });

        usePromptTemplateStore.getState().resetToDefaults();
        const templates = usePromptTemplateStore.getState().templates;
        expect(templates.map(({ type, title, prompt, tags }) => ({ type, title, prompt, tags }))).toEqual(createDefaultTemplates().map(({ type, title, prompt, tags }) => ({ type, title, prompt, tags })));
    });
});
