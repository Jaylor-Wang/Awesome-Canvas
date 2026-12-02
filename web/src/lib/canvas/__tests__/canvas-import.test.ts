// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";

import { importCanvasProjects } from "../canvas-import";
import { setMediaBlob } from "@/services/file-storage";
import { setImageBlob } from "@/services/image-storage";

vi.mock("@/services/file-storage", () => ({ setMediaBlob: vi.fn() }));
vi.mock("@/services/image-storage", () => ({ setImageBlob: vi.fn() }));

describe("canvas ZIP import", () => {
    it("isolates an archived media key and rewrites nested references without changing text", async () => {
        const project = {
            nodes: [{ metadata: { content: "image:existing", storageKey: "image:existing", references: ["video:existing"], images: [{ storageKey: "image:existing" }] } }],
            chatSessions: [{ messages: [{ references: [{ storageKey: "image:existing" }] }] }],
        };
        const files = [
            { storageKey: "image:existing", path: "picture.png", mimeType: "image/png" },
            { storageKey: "video:existing", path: "movie.mp4", mimeType: "video/mp4" },
        ];
        const archive = zipSync({
            "projects.json": strToU8(JSON.stringify({ app: "infinite-canvas", version: 3, projects: [{ project, files }] })),
            "picture.png": new Uint8Array([1]),
            "movie.mp4": new Uint8Array([2]),
        });
        const [imported] = await importCanvasProjects(new Blob([new Uint8Array(archive)]));
        const [imageKey, image] = vi.mocked(setImageBlob).mock.calls[0]!;
        const [videoKey, video] = vi.mocked(setMediaBlob).mock.calls[0]!;
        expect(imageKey).toMatch(new RegExp(`^image:${imported!.id}/.*\\.png$`));
        expect(videoKey).toMatch(new RegExp(`^video:${imported!.id}/.*\\.mp4$`));
        expect(imageKey).not.toBe("image:existing");
        expect(videoKey).not.toBe("video:existing");
        expect(image.type).toBe("image/png");
        expect(video.type).toBe("video/mp4");
        expect(imported).toMatchObject({
            nodes: [{ metadata: { content: "image:existing", storageKey: imageKey, references: [videoKey], images: [{ storageKey: imageKey }] } }],
            chatSessions: [{ messages: [{ references: [{ storageKey: imageKey }] }] }],
        });
    });
});
