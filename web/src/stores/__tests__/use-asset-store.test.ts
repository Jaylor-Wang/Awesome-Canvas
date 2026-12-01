import { afterEach, describe, expect, it, vi } from "vitest";
import { retryAssetHydration, useAssetStore, type ImageAsset } from "../use-asset-store";
import { resolveImageUrl, uploadImage } from "@/services/image-storage";

const { readCatalog, writeCatalog } = vi.hoisted(() => ({
    readCatalog: vi.fn<() => Promise<string | null>>().mockResolvedValue(null),
    writeCatalog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/localforage-storage", () => ({
    readStoredCollection: readCatalog,
    localForageStorage: { setItem: writeCatalog, removeItem: vi.fn() },
    canvasIndexedDbStorage: { getItem: async () => null },
}));
vi.mock("@/services/image-storage", () => ({ resolveImageUrl: vi.fn(), ensureImagePreview: vi.fn(), uploadImage: vi.fn() }));
vi.mock("@/stores/use-local-directory-store", () => ({ useLocalDirectoryStore: { getState: () => ({ onAssetAdded: vi.fn() }) } }));

const key = "infinite-canvas:asset_store";
const image: ImageAsset = {
    id: "existing",
    kind: "image",
    title: "Existing asset",
    tags: [],
    coverUrl: "blob:old",
    data: { dataUrl: "blob:old", storageKey: "image:existing", width: 10, height: 10, bytes: 42, mimeType: "image/png" },
    createdAt: "2025-01-01",
    updatedAt: "2025-01-01",
};
const catalog = JSON.stringify({ state: { assets: [image] }, version: 0 });

afterEach(() => vi.restoreAllMocks());

describe("asset catalog hydration", () => {
    it("only persists legacy media migration when the entire catalog has loaded", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        writeCatalog.mockClear();
        const legacy: ImageAsset = { ...image, id: "legacy", data: { ...image.data, dataUrl: "data:image/png;base64,AAAA", storageKey: undefined } };
        readCatalog.mockResolvedValue(JSON.stringify({ state: { assets: [legacy, image] }, version: 0 }));
        vi.mocked(uploadImage).mockResolvedValue({ ...legacy.data, url: "blob:migrated", storageKey: "image:migrated" });
        vi.mocked(resolveImageUrl).mockRejectedValueOnce(new Error("Media unavailable")).mockResolvedValue("blob:restored");

        await useAssetStore.persist.rehydrate();
        expect(useAssetStore.getState().hydrated).toBe(false);
        expect(writeCatalog).not.toHaveBeenCalled();
        await retryAssetHydration();
        expect(useAssetStore.getState().hydrated).toBe(true);
        expect(writeCatalog).toHaveBeenCalledTimes(1);
        expect(JSON.parse(writeCatalog.mock.lastCall?.[1]).state.assets).toMatchObject([{ id: "legacy", data: { storageKey: "image:migrated" } }, { id: image.id }]);
    });

    it.each(["read", "JSON", "media"])("does not write or accept mutations after a %s failure, then recovers on retry", async (failure) => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        writeCatalog.mockClear();
        readCatalog.mockResolvedValue(catalog);
        vi.mocked(resolveImageUrl).mockResolvedValue("blob:restored");
        if (failure === "read") readCatalog.mockRejectedValueOnce(new Error("Catalog unavailable"));
        if (failure === "JSON") readCatalog.mockResolvedValueOnce("{broken");
        if (failure === "media") vi.mocked(resolveImageUrl).mockRejectedValueOnce(new Error("Media unavailable"));

        await useAssetStore.persist.rehydrate();
        expect(useAssetStore.getState()).toMatchObject({ hydrated: false, hydrationError: expect.any(Error) });
        expect(log).toHaveBeenCalled();
        expect(() => useAssetStore.getState().addAsset({ kind: "text", title: "New", tags: [], coverUrl: "", data: { content: "text" } })).toThrow();
        expect(writeCatalog).not.toHaveBeenCalled();

        const retry = retryAssetHydration();
        expect(useAssetStore.getState()).toMatchObject({ hydrated: false, hydrationError: null });
        await retry;
        expect(useAssetStore.getState()).toMatchObject({ hydrated: true, hydrationError: null, assets: [{ id: image.id, coverUrl: "blob:restored" }] });
        expect(writeCatalog).not.toHaveBeenCalled();
        useAssetStore.getState().updateAsset(image.id, { title: "Renamed" });
        expect(writeCatalog).toHaveBeenCalledTimes(1);
        expect(writeCatalog.mock.lastCall?.[0]).toBe(key);
        expect(JSON.parse(writeCatalog.mock.lastCall?.[1]).state.assets).toMatchObject([{ id: image.id, title: "Renamed" }]);
    });
});
