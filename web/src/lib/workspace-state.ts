import type { StateStorage } from "zustand/middleware";
import { canSendKeepaliveSync, getKeepalivePayloadBytes, hasCachedGatewayToken, KEEPALIVE_MAX_BYTES, WorkspaceStorageError, workspaceJson } from "@/services/workspace-storage";

export type WorkspaceProjectLoadError = { id: string; status: number; error: string };

const projectRevisions = new Map<string, string | null>();
let lastLoadErrors: WorkspaceProjectLoadError[] = [];

function projectPayload(project: { id: string }, force?: boolean) {
    const revision = force ? undefined : (projectRevisions.get(project.id) ?? null);
    return force ? { project, force: true } : { project, revision };
}

export const workspaceCanvasStorage = {
    getLoadErrors(): WorkspaceProjectLoadError[] {
        return lastLoadErrors;
    },
    async getItem(_name: string, options?: { syncRevisions?: boolean }) {
        const response = await workspaceJson<{
            state: unknown;
            projectRevisions?: Record<string, string>;
            errors?: WorkspaceProjectLoadError[];
        }>("/canvas");
        if (options?.syncRevisions !== false) {
            projectRevisions.clear();
            if (response.projectRevisions) {
                for (const [id, revision] of Object.entries(response.projectRevisions)) {
                    projectRevisions.set(id, revision);
                }
            }
            lastLoadErrors = Array.isArray(response.errors) ? response.errors : [];
        }
        return JSON.stringify({ state: response.state, version: 0 });
    },
    async readProject<T extends { id: string }>(id: string, accept: () => boolean): Promise<T | null> {
        try {
            const response = await workspaceJson<{ revision: string; project: T }>(`/canvas/project?id=${encodeURIComponent(id)}`);
            if (accept()) projectRevisions.set(id, response.revision);
            return response.project;
        } catch (error) {
            if (error instanceof WorkspaceStorageError && error.status === 404) {
                if (accept()) projectRevisions.delete(id);
                return null;
            }
            throw error;
        }
    },
    async saveProject(project: { id: string }, options?: { keepalive?: boolean; force?: boolean }) {
        const result = await workspaceJson<{ ok: boolean; revision?: string }>("/canvas/project", projectPayload(project, options?.force), {
            keepalive: options?.keepalive,
        });
        if (result?.revision) projectRevisions.set(project.id, result.revision);
    },
    async deleteProjects(deletions: Array<{ id: string; deletedAt: string }>, options?: { keepalive?: boolean }) {
        await workspaceJson("/canvas/delete", { deletions }, { keepalive: options?.keepalive });
        for (const item of deletions) projectRevisions.delete(item.id);
    },
    canKeepaliveProject(project: { id: string }, force?: boolean) {
        return canSendKeepaliveSync(projectPayload(project, force));
    },
    canKeepaliveDeletions(deletions: Array<{ id: string; deletedAt: string }>) {
        return canSendKeepaliveSync({ deletions });
    },
    canKeepaliveBatch(projects: Array<{ id: string }>, deletions: Array<{ id: string; deletedAt: string }>) {
        if (!projects.length && !deletions.length) return true;
        if (!hasCachedGatewayToken()) return false;
        let totalBytes = 0;
        for (const project of projects) {
            totalBytes += getKeepalivePayloadBytes(projectPayload(project));
            if (totalBytes > KEEPALIVE_MAX_BYTES) return false;
        }
        if (deletions.length) {
            totalBytes += getKeepalivePayloadBytes({ deletions });
        }
        return totalBytes <= KEEPALIVE_MAX_BYTES;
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
