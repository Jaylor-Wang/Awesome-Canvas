import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Router, type Request, type Response } from "express";

const idPattern = /^[\w-]+$/;
const mediaPattern = /^(image|video|audio|file|video-reference|audio-reference|text):([\w-]+\/)?([\w-]+(?:\.[a-z0-9]+)?)$/;
const storedMimePattern = /^(?:(?:image|video|audio)\/[\w.+-]+|text\/(?:plain|markdown))$/i;
const displayExtension = /\.(?:png|jpg|jpeg|webp|gif|avif|bmp|mp4|webm|mov|ogv|mkv|mp3|m4a|wav|ogg|weba|flac|aac|txt|md)$/;
const mediaDirs = { image: "images", video: "videos", audio: "audios", file: "files", "video-reference": "videos", "audio-reference": "audios", text: "texts" } as const;
const recordFiles = new Map([["infinite-canvas:asset_store", "catalog.json"], ["infinite-canvas:prompt_template_store", "prompt-templates.json"]]);

type Project = { id: string; [key: string]: unknown };
type Deletion = { id: string; deletedAt: string };
type CanvasState = { projects: Project[]; deletedProjects: Deletion[] };
type ProjectReadError = { id: string; status: number; error: string };
type CanvasReadResult = CanvasState & { projectRevisions: Record<string, string>; errors: ProjectReadError[] };

class StorageError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code?: string,
    ) {
        super(message);
    }
}

async function statIfPresent(file: string) {
    return lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
}

// Reject links and junctions at every managed path component.
async function directory(path: string, create: boolean) {
    if (create) await mkdir(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const stat = await statIfPresent(path);
    if (stat && !stat.isDirectory()) throw new StorageError(409, "Invalid workspace directory");
    return Boolean(stat);
}

async function regularFile(path: string) {
    const stat = await statIfPresent(path);
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new StorageError(409, "Invalid workspace file");
    return Boolean(stat);
}

async function readJson<T>(path: string): Promise<T | null> {
    return (await regularFile(path)) ? JSON.parse(await readFile(path, "utf8")) as T : null;
}

async function atomicWrite(path: string, write: (temporary: string) => Promise<void>) {
    await regularFile(path);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        await write(temporary);
        await rename(temporary, path);
    } finally {
        await rm(temporary, { force: true });
    }
}

function writeJson(path: string, data: unknown) {
    return atomicWrite(path, (temporary) => writeFile(temporary, JSON.stringify(data, null, 2), { flag: "wx" }));
}

function checkId(id: unknown): id is string {
    // Avoid Windows device names and the shared library namespace.
    return typeof id === "string" && idPattern.test(id) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id);
}

export function createWorkspaceStorage(rootPath: string) {
    const router = Router();
    const root = resolve(rootPath);
    const deletedPath = join(root, ".deleted-projects.json");
    let revision = randomUUID();
    let pending: Promise<unknown> = Promise.resolve();

    function projectRevision(project: Project) {
        return createHash("sha256").update(JSON.stringify(project)).digest("hex");
    }

    function register(method: "get" | "post", path: string, handle: (req: Request, res: Response) => Promise<unknown>) {
        router[method](path, async (req, res) => {
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("X-Content-Type-Options", "nosniff");
            try {
                await directory(root, true);
                await handle(req, res);
            } catch (error) {
                if (res.headersSent || res.destroyed) return;
                res.status(error instanceof StorageError ? error.status : 500).json({
                    error: error instanceof StorageError ? error.message : "Local workspace I/O failed",
                    ...(error instanceof StorageError && error.code ? { code: error.code } : {}),
                });
            }
        });
    }

    function serialize<T>(work: () => Promise<T>) {
        const result = pending.then(work);
        pending = result.catch(() => undefined);
        return result;
    }

    async function readDeletedProjects() {
        return (await readJson<Deletion[]>(deletedPath)) ?? [];
    }

    async function readProjectFile(id: string): Promise<Project | null> {
        const folder = join(root, id);
        if (!(await directory(folder, false))) return null;
        const project = await readJson<Project>(join(folder, "project.json"));
        if (project && project.id !== id) throw new StorageError(409, "Project ID does not match its directory");
        return project;
    }

    async function readCanvas(): Promise<CanvasReadResult> {
        const deletedProjects = await readDeletedProjects();
        const deletedIds = new Set(deletedProjects.map(({ id }) => id));
        const projects: Project[] = [];
        const revisions: Record<string, string> = Object.create(null);
        const errors: ProjectReadError[] = [];
        for (const entry of await readdir(root, { withFileTypes: true })) {
            if (!entry.isDirectory() || !checkId(entry.name) || deletedIds.has(entry.name)) continue;
            try {
                const project = await readProjectFile(entry.name);
                if (project) {
                    projects.push(project);
                    revisions[project.id] = projectRevision(project);
                }
            } catch (error) {
                errors.push({
                    id: entry.name,
                    status: error instanceof StorageError ? error.status : 500,
                    error: error instanceof Error ? error.message : "Failed to read project",
                });
            }
        }
        projects.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
        return { projects, deletedProjects, projectRevisions: revisions, errors };
    }

    register("get", "/", async (_req, res) => res.json({ root }));
    register("get", "/canvas", (_req, res) =>
        serialize(async () => {
            const { projects, deletedProjects, projectRevisions: revisions, errors } = await readCanvas();
            res.json({
                revision,
                state: { projects, deletedProjects },
                projectRevisions: revisions,
                ...(errors.length ? { errors } : {}),
            });
        }),
    );
    register("get", "/canvas/project", (req, res) =>
        serialize(async () => {
            const id = String(req.query.id ?? "");
            if (!checkId(id)) throw new StorageError(400, "Invalid project ID");
            const deletedProjects = await readDeletedProjects();
            if (deletedProjects.some((item) => item.id === id)) throw new StorageError(404, "Project deleted", "PROJECT_DELETED");
            const project = await readProjectFile(id);
            if (!project) return void res.status(404).json({ error: "Project not found" });
            res.json({ revision: projectRevision(project), project });
        }),
    );
    register("post", "/canvas/project", (req, res) =>
        serialize(async () => {
            const project = req.body?.project as Project | undefined;
            if (!project || typeof project !== "object" || !checkId(project.id)) throw new StorageError(400, "Invalid project payload");
            const deletedProjects = await readDeletedProjects();
            if (deletedProjects.some((item) => item.id === project.id)) {
                throw new StorageError(409, "Project was deleted in another window.", "PROJECT_DELETED");
            }
            if (req.body?.force !== true) {
                const current = await readProjectFile(project.id);
                const currentRevision = current ? projectRevision(current) : null;
                const nextRevision = projectRevision(project);
                if (current && nextRevision === currentRevision) {
                    return void res.json({ ok: true, revision: currentRevision });
                }
                if ((req.body?.revision ?? null) !== currentRevision) {
                    throw new StorageError(409, "Project changed in another window. Reload or explicitly overwrite it.", "PROJECT_CONFLICT");
                }
            }
            const folder = join(root, project.id);
            await directory(folder, true);
            await writeJson(join(folder, "project.json"), project);
            const nextRevision = projectRevision(project);
            revision = randomUUID();
            res.json({ ok: true, revision: nextRevision });
        }),
    );
    register("post", "/canvas/delete", (req, res) =>
        serialize(async () => {
            const deletions = req.body?.deletions as Deletion[] | undefined;
            if (!Array.isArray(deletions) || deletions.some((item) => !checkId(item?.id) || typeof item?.deletedAt !== "string")) {
                throw new StorageError(400, "Invalid project deletions");
            }
            const previous = await readDeletedProjects();
            const merged = new Map(previous.map((item) => [item.id, item]));
            for (const item of deletions) {
                const existing = merged.get(item.id);
                if (!existing || item.deletedAt >= existing.deletedAt) merged.set(item.id, { id: item.id, deletedAt: item.deletedAt });
            }
            const nextDeletions = [...merged.values()];
            if (JSON.stringify(previous) !== JSON.stringify(nextDeletions)) await writeJson(deletedPath, nextDeletions);
            revision = randomUUID();
            res.json({ ok: true, deletedProjects: nextDeletions });
        }),
    );
    register("post", "/canvas", (req, res) => serialize(async () => {
        if (req.body?.revision !== revision) throw new StorageError(409, "Workspace changed in another window. Retry saving.");
        const state = req.body?.state as CanvasState | undefined;
        if (!state || !Array.isArray(state.projects) || !Array.isArray(state.deletedProjects) || state.projects.some((project) => !checkId(project?.id)) || state.deletedProjects.some((item) => !checkId(item?.id) || typeof item.deletedAt !== "string")) {
            throw new StorageError(400, "Invalid canvas state");
        }
        const previous = await readCanvas();
        const existing = new Map(previous.projects.map((project) => [project.id, JSON.stringify(project)]));
        const deleted = new Set(state.deletedProjects.map(({ id }) => id));
        if (previous.projects.some(({ id }) => !deleted.has(id) && !state.projects.some((project) => project.id === id))) throw new StorageError(400, "Missing project deletion record");
        // Advance the revision even if a later file write fails after earlier writes succeeded.
        revision = randomUUID();
        for (const project of state.projects) {
            if (deleted.has(project.id) || existing.get(project.id) === JSON.stringify(project)) continue;
            const folder = join(root, project.id);
            await directory(folder, true);
            await writeJson(join(folder, "project.json"), project);
        }
        if (JSON.stringify(previous.deletedProjects) !== JSON.stringify(state.deletedProjects)) await writeJson(deletedPath, state.deletedProjects);
        res.json({ ok: true });
    }));

    function recordPath(req: Request) {
        const file = recordFiles.get(String(req.query.key));
        if (!file) throw new StorageError(400, "Unknown workspace record");
        return join(root, ".library", file);
    }
    register("get", "/record", async (req, res) => {
        const path = recordPath(req);
        const exists = await directory(join(root, ".library"), false);
        res.json({ value: exists ? await readJson<unknown>(path) : null });
    });
    register("post", "/record", (req, res) => serialize(async () => {
        const path = recordPath(req);
        if (!("value" in (req.body ?? {}))) throw new StorageError(400, "Missing record value");
        await directory(join(root, ".library"), true);
        await writeJson(path, req.body.value);
        res.json({ ok: true });
    }));

    async function mediaPath(req: Request, create: boolean) {
        const match = mediaPattern.exec(String(req.query.key));
        if (!match) throw new StorageError(400, "Invalid workspace media key");
        const [, kind, owner, name] = match as unknown as [string, keyof typeof mediaDirs, string | undefined, string];
        const project = owner?.slice(0, -1);
        if ((project && !checkId(project)) || !checkId(name.split(".")[0])) throw new StorageError(400, "Invalid workspace media key");
        const folder = join(root, project || ".library");
        if (!(await directory(folder, create))) return null;
        const media = join(folder, mediaDirs[kind]);
        if (!(await directory(media, create))) return null;
        // Old archive keys can share a directory across kind prefixes.
        return join(media, name.includes(".") && project && !kind.endsWith("-reference") ? name : `${kind}-${name}`);
    }
    register("get", "/media", async (req, res) => {
        const path = await mediaPath(req, false);
        if (!path || !(await regularFile(path))) return void res.status(404).end();
        res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
        if (!displayExtension.test(path)) {
            const mime = await readJson<string>(`${path}.mime.json`);
            res.type(typeof mime === "string" && storedMimePattern.test(mime) ? mime : "application/octet-stream");
        }
        res.sendFile(basename(path), { root: dirname(path), cacheControl: false }, (error) => {
            if (error && !res.headersSent && !res.destroyed) res.status(500).end();
        });
    });
    register("post", "/media", async (req, res) => {
        if (!req.is("application/octet-stream")) throw new StorageError(415, "Expected a binary upload");
        const path = await mediaPath(req, true);
        if (!path) throw new StorageError(500, "Missing media directory");
        await atomicWrite(path, (temporary) => pipeline(req, createWriteStream(temporary, { flags: "wx" })));
        const mime = req.get("x-canvas-media-type")?.split(";")[0] ?? "";
        if (!displayExtension.test(path)) await writeJson(`${path}.mime.json`, storedMimePattern.test(mime) ? mime : null);
        res.json({ ok: true });
    });
    return router;
}
