import type { StateStorage } from "zustand/middleware";
import { workspaceJson } from "@/services/workspace-storage";

export const workspaceCanvasStorage = {
    async getItem(_name: string) {
        const { state } = await workspaceJson<{ state: unknown }>("/canvas");
        return JSON.stringify({ state, version: 0 });
    },
    async updateItem(_name: string, update: (current: string | null) => string) {
        const { revision, state } = await workspaceJson<{ revision: string; state: unknown }>("/canvas");
        const next = JSON.parse(update(JSON.stringify({ state, version: 0 })));
        await workspaceJson("/canvas", { revision, state: next.state });
    },
    async removeItem(_name: string) {
        throw new Error("Delete projects explicitly to clear the canvas workspace");
    },
};

function recordPath(name: string) {
    return `/record?key=${encodeURIComponent(name)}`;
}

export async function readStoredCollection(name: string): Promise<string | null> {
    const { value } = await workspaceJson<{ value: unknown }>(recordPath(name));
    return value === null ? null : JSON.stringify(value);
}

let recordWrite: Promise<unknown> = Promise.resolve();

function writeRecord(name: string, value: unknown) {
    const result = recordWrite.then(async () => {
        await workspaceJson(recordPath(name), { value });
    });
    recordWrite = result.catch(() => undefined);
    return result;
}

export const workspaceRecordStorage = {
    getItem: readStoredCollection,
    setItem: (name, value) => writeRecord(name, JSON.parse(value)),
    removeItem: (name) => writeRecord(name, null),
} satisfies StateStorage;
