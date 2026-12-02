import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupUnusedImages, resolveImageUrl } from "../image-storage";
import { cleanupUnusedMedia, resolveMediaUrl } from "../file-storage";
import { readWorkspaceMedia } from "../workspace-storage";

vi.mock("../workspace-storage", () => ({ readWorkspaceMedia: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

describe("media cleanup", () => {
    it("keeps referenced object URLs and releases only unused URLs without deleting disk files", async () => {
        let sequence = 0;
        const revokeObjectURL = vi.fn();
        const createObjectURL = vi.fn(() => `blob:${++sequence}`);
        vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
        vi.mocked(readWorkspaceMedia).mockResolvedValue(new Blob(["media"]));

        const reference = await resolveImageUrl("image:reference");
        const chat = await resolveImageUrl("image:chat");
        const unusedImage = await resolveImageUrl("image:unreferenced");
        const clip = await resolveMediaUrl("video-reference:clip");
        const voice = await resolveMediaUrl("audio:voice");
        const unusedVideo = await resolveMediaUrl("video:unreferenced");
        const used = {
            projects: [
                {
                    nodes: [{ metadata: { references: ["image:reference", "video-reference:clip", "audio:voice"], prompt: "image:unreferenced", content: "video:unreferenced" } }],
                    chatSessions: [{ messages: [{ references: [{ storageKey: "image:chat" }] }] }],
                },
            ],
        };

        cleanupUnusedImages(used);
        cleanupUnusedMedia(used);
        expect(revokeObjectURL.mock.calls).toEqual([[unusedImage], [unusedVideo]]);
        expect(await resolveImageUrl("image:reference")).toBe(reference);
        expect(await resolveImageUrl("image:chat")).toBe(chat);
        expect(await resolveMediaUrl("video-reference:clip")).toBe(clip);
        expect(await resolveMediaUrl("audio:voice")).toBe(voice);
        expect(await resolveMediaUrl("video:unreferenced")).not.toBe(unusedVideo);
    });
});
