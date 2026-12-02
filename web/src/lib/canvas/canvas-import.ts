import { nanoid } from "nanoid";
import { createWorkspaceMediaKey } from "@/services/workspace-storage";

import { readZip } from "@/lib/zip";
import { setMediaBlob } from "@/services/file-storage";
import { setImageBlob } from "@/services/image-storage";
import type { CanvasExportFile } from "@/types/canvas-export";

function remapMediaReferences(value: unknown, keys: Map<string, string>, field?: string): unknown {
    if (typeof value === "string" && (field === "storageKey" || field === "references")) return keys.get(value) ?? value;
    if (Array.isArray(value)) return value.map((item) => remapMediaReferences(item, keys, field));
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapMediaReferences(item, keys, key)]));
    }
    return value;
}

export async function importCanvasProjects(file: Blob) {
    const zip = await readZip(file);
    const manifest = zip.get("projects.json");
    if (!manifest) throw new Error("Missing projects.json");
    const { projects } = JSON.parse(await manifest.text()) as CanvasExportFile;

    // Allocate fresh media keys per imported project before writing any blobs.
    const imports = projects.map(({ project, files }) => {
        const id = nanoid();
        const keys = new Map<string, string>();
        const blobs = files.flatMap(({ storageKey, path, mimeType }) => {
            const blob = zip.get(path);
            if (!blob || keys.has(storageKey)) return [];
            const separator = storageKey.indexOf(":");
            const prefix = separator > 0 ? storageKey.slice(0, separator) : "file";
            const typedBlob = blob.type ? blob : blob.slice(0, blob.size, mimeType);
            const newKey = createWorkspaceMediaKey(prefix, typedBlob.type, id);
            keys.set(storageKey, newKey);
            return [{ key: newKey, blob: typedBlob }];
        });
        return { project: remapMediaReferences({ ...project, id }, keys) as typeof project, blobs };
    });

    await Promise.all(imports.flatMap(({ blobs }) => blobs.map(({ key, blob }) => (key.startsWith("image:") ? setImageBlob(key, blob) : setMediaBlob(key, blob)))));
    return imports.map(({ project }) => project);
}
