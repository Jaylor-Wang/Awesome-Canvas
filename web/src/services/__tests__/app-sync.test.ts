import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncAppDataToWebdav } from "../app-sync";
import { downloadWebdavFile, uploadWebdavFile, WEBDAV_MANIFEST_FILE_NAME } from "../webdav-sync";
import { getImageBlob, resolveImageUrl, setImageBlob } from "../image-storage";
import { registerCanvasBeforeFlush, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore, type ImageAsset, type TextAsset } from "@/stores/use-asset-store";
import { defaultWebdavSyncConfig } from "@/stores/use-webdav-store";

vi.mock("../webdav-sync", () => ({ WEBDAV_MANIFEST_FILE_NAME: "manifest.json", downloadWebdavFile: vi.fn(), uploadWebdavFile: vi.fn() }));
vi.mock("../image-storage", () => ({ getImageBlob: vi.fn(), setImageBlob: vi.fn(), resolveImageUrl: vi.fn(), ensureImagePreview: vi.fn() }));
vi.mock("@/lib/workspace-state", () => ({
    workspaceCanvasStorage: { getItem: async () => null, saveProject: async () => {}, deleteProjects: async () => {}, removeItem: async () => {} },
    workspaceRecordStorage: { setItem: async () => {}, removeItem: async () => {} },
    readStoredCollection: async () => null,
}));

const manifest = (domain: string, data: unknown, files: unknown[] = []) => new Blob([JSON.stringify({ app: "infinite-canvas", version: 1, domain, data, files })]);
const config = defaultWebdavSyncConfig;

function uploadedManifest(domain: string) {
    const call = vi.mocked(uploadWebdavFile).mock.calls.find(([, path]) => path === `${domain}/${WEBDAV_MANIFEST_FILE_NAME}`);
    if (!call) throw new Error(`Missing uploaded ${domain} manifest`);
    return call[2].text().then((text) => JSON.parse(text));
}

const oldTime = "2025-01-01T00:00:00.000Z";
const remoteTime = "2100-01-01T00:00:00.000Z";
const mediaKey = "image:reference";
const mediaPath = "canvas/files/reference.png";

describe("WebDAV sync", () => {
    beforeEach(() => vi.stubGlobal("Blob", NodeBlob));
    afterEach(() => vi.unstubAllGlobals());
    it("flushes and preserves a buffered canvas edit and deletions made while downloading media", async () => {
        await useCanvasStore.persist.rehydrate();
        await useAssetStore.persist.rehydrate();
        const canvas = useCanvasStore.getState();
        const id = canvas.createProject("Local title");
        const deletedId = canvas.createProject("To delete");
        const project = canvas.openProject(id)!;
        const deleted = canvas.openProject(deletedId)!;
        const remoteNode = { id: "remote", type: "image" as const, title: "Remote", position: { x: 0, y: 0 }, width: 10, height: 10, metadata: { references: [mediaKey] } };
        const localNode = { ...remoteNode, id: "local", title: "Edited while downloading" };
        const started = Promise.withResolvers<void>();
        const download = Promise.withResolvers<Blob>();
        const blob = new Blob(["image"], { type: "image/png" });
        vi.mocked(getImageBlob).mockResolvedValue(null);
        vi.mocked(setImageBlob).mockImplementation(async () => {
            vi.mocked(getImageBlob).mockResolvedValue(blob);
            return "blob:reference";
        });
        vi.mocked(downloadWebdavFile).mockImplementation(async (_config, path) => {
            if (path === mediaPath) {
                started.resolve();
                return download.promise;
            }
            if (path.startsWith("canvas/"))
                return manifest(
                    "canvas",
                    {
                        projects: [
                            { ...project, nodes: [remoteNode], updatedAt: remoteTime },
                            { ...deleted, updatedAt: remoteTime },
                        ],
                        deleted: [],
                    },
                    [{ storageKey: mediaKey, path: mediaPath, mimeType: blob.type, bytes: blob.size }],
                );
            return null;
        });
        let pendingEdit = false;
        const unsubscribe = registerCanvasBeforeFlush(() => {
            if (pendingEdit) {
                pendingEdit = false;
                canvas.updateProject(id, { nodes: [localNode] });
            }
        });
        try {
            const sync = syncAppDataToWebdav(config);
            await started.promise;
            pendingEdit = true;
            canvas.deleteProjects([deletedId]);
            const newId = canvas.createProject("Added while downloading");
            download.resolve(blob);
            await sync;
            expect(canvas.openProject(id)?.nodes).toEqual([localNode]);
            expect(canvas.openProject(deletedId)).toBeNull();
            expect(canvas.openProject(newId)?.title).toBe("Added while downloading");
            const uploaded = await uploadedManifest("canvas");
            expect(uploaded.data.projects.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining([id, newId]));
            expect(uploaded.data.projects).not.toContainEqual(expect.objectContaining({ id: deletedId }));
            expect(uploaded.data.deleted).toContainEqual(expect.objectContaining({ id: deletedId }));
            expect(uploaded.files).toContainEqual(expect.objectContaining({ storageKey: mediaKey }));
        } finally {
            unsubscribe();
        }
    });

    it("does not replace a remote manifest when local projects are unreadable or conflicted", async () => {
        await useCanvasStore.persist.rehydrate();
        await useAssetStore.persist.rehydrate();
        vi.mocked(downloadWebdavFile).mockClear();
        vi.mocked(uploadWebdavFile).mockClear();
        try {
            useCanvasStore.setState({ loadErrors: [{ id: "broken", status: 500, error: "Unreadable" }] });
            await expect(syncAppDataToWebdav(config)).rejects.toThrow();
            useCanvasStore.setState({ loadErrors: [], conflictProjectIds: ["conflicted"] });
            await expect(syncAppDataToWebdav(config)).rejects.toThrow();
            expect(downloadWebdavFile).not.toHaveBeenCalled();
            expect(uploadWebdavFile).not.toHaveBeenCalled();
        } finally {
            useCanvasStore.setState({ loadErrors: [], conflictProjectIds: [] });
        }
    });

    it("merges against live assets after remote media hydration without resurrecting a removed asset", async () => {
        vi.mocked(uploadWebdavFile).mockClear();
        await useCanvasStore.persist.rehydrate();
        await useAssetStore.persist.rehydrate();
        const text: TextAsset = { id: "text", kind: "text", title: "Before", tags: [], coverUrl: "", data: { content: "Before" }, createdAt: oldTime, updatedAt: oldTime };
        const removed = { ...text, id: "removed" };
        const remoteImage: ImageAsset = { ...text, id: "image", kind: "image", coverUrl: "blob:remote", data: { dataUrl: "blob:remote", storageKey: "image:remote", width: 1, height: 1, bytes: 1, mimeType: "image/png" } };
        useAssetStore.getState().replaceAssets([text, removed]);
        const started = Promise.withResolvers<void>();
        const hydration = Promise.withResolvers<string>();
        vi.mocked(resolveImageUrl).mockImplementation(() => {
            started.resolve();
            return hydration.promise;
        });
        vi.mocked(downloadWebdavFile).mockImplementation(async (_config, path) =>
            path.startsWith("assets/") ? manifest("assets", { assets: [{ ...text, title: "Remote", updatedAt: remoteTime }, { ...removed, updatedAt: remoteTime }, remoteImage] }) : null,
        );
        const sync = syncAppDataToWebdav(config);
        await started.promise;
        useAssetStore.getState().replaceAssets([
            { ...text, title: "Edited locally" },
            { ...text, id: "new", title: "Added locally" },
        ]);
        hydration.resolve("blob:local");
        await sync;
        const expected = [expect.objectContaining({ id: "text", title: "Edited locally" }), expect.objectContaining({ id: "new" }), expect.objectContaining({ id: "image", coverUrl: "blob:local" })];
        expect(useAssetStore.getState().assets).toHaveLength(3);
        expect(useAssetStore.getState().assets).toEqual(expect.arrayContaining(expected));
        const uploaded = await uploadedManifest("assets");
        expect(uploaded.data.assets).toHaveLength(3);
        expect(uploaded.data.assets).toEqual(expect.arrayContaining(expected));
    });
});
