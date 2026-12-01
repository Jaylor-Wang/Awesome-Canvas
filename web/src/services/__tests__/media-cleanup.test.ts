import { describe, expect, it, vi } from "vitest";
import { cleanupUnusedImages } from "../image-storage";
import { cleanupUnusedMedia } from "../file-storage";

const { stores } = vi.hoisted(() => ({
    stores: new Map<string, Map<string, unknown>>(),
}));
vi.mock("localforage", () => ({
    default: {
        config: vi.fn(),
        createInstance: ({ storeName }: { storeName: string }) => {
            const entries = new Map<string, unknown>();
            stores.set(storeName, entries);
            return {
                iterate: async (visit: (value: unknown, key: string) => void) => entries.forEach(visit),
                removeItem: async (key: string) => entries.delete(key),
            };
        },
    },
}));

describe("media cleanup", () => {
    it("keeps nested reference-only media and removes actually unreferenced blobs and previews", async () => {
        const images = stores.get("image_files")!;
        const previews = stores.get("image_previews")!;
        const files = stores.get("media_files")!;
        for (const key of ["image:reference", "image:chat", "image:unreferenced"]) {
            images.set(key, {});
            previews.set(key, {});
        }
        for (const key of ["video-reference:clip", "audio:voice", "video:unreferenced"]) files.set(key, {});
        const used = {
            projects: [
                {
                    nodes: [{ metadata: { references: ["image:reference", "video-reference:clip", "audio:voice"], prompt: "image:unreferenced", content: "video:unreferenced" } }],
                    chatSessions: [{ messages: [{ references: [{ storageKey: "image:chat" }] }] }],
                },
            ],
        };

        await cleanupUnusedImages(used);
        await cleanupUnusedMedia(used);
        expect([...images.keys()]).toEqual(["image:reference", "image:chat"]);
        expect([...previews.keys()]).toEqual(["image:reference", "image:chat"]);
        expect([...files.keys()]).toEqual(["video-reference:clip", "audio:voice"]);
    });
});
