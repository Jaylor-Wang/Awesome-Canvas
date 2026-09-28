import type { ImageCropRect, ImageSplitParams, ImageSplitPiece, ImageUpscaleParams, ImageUpscaleAlgorithm } from "@/lib/canvas/canvas-image-data";

export type ImageWorkerRequest =
    | { id: string; type: "crop"; dataUrl: string; crop?: ImageCropRect }
    | { id: string; type: "split"; dataUrl: string; params: ImageSplitParams }
    | { id: string; type: "upscale"; dataUrl: string; params: ImageUpscaleParams };

export type ImageWorkerResponse =
    | { id: string; success: true; result: string | ImageSplitPiece[] }
    | { id: string; success: false; error: string };

const MAX_UPSCALE_LONG_EDGE = 4096;

async function blobToDataUrl(blob: Blob): Promise<string> {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
    return promise;
}

async function loadBitmap(dataUrl: string): Promise<ImageBitmap> {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    return await createImageBitmap(blob);
}

function buildSplitCuts(lines: number[] | undefined, size: number, count: number) {
    if (!lines?.length) return Array.from({ length: count + 1 }, (_, index) => Math.floor((index * size) / count));
    return [0, ...lines.map((line) => Math.round(line * size)).filter((line) => line > 0 && line < size).sort((a, b) => a - b), size];
}

async function drawCropOffscreen(bitmap: ImageBitmap, sx: number, sy: number, sw: number, sh: number): Promise<string> {
    const canvas = new OffscreenCanvas(Math.max(1, sw), Math.max(1, sh));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to get 2d context from OffscreenCanvas");
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return blobToDataUrl(blob);
}

function drawResizeCanvas(
    source: CanvasImageSource,
    sourceWidth: number,
    sourceHeight: number,
    width: number,
    height: number,
    algorithm: ImageUpscaleAlgorithm
): OffscreenCanvas {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    ctx.imageSmoothingEnabled = algorithm !== "nearest";
    ctx.imageSmoothingQuality = algorithm === "bilinear" ? "medium" : "high";
    ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
    return canvas;
}

async function drawStepUpscale(bitmap: ImageBitmap, width: number, height: number): Promise<string> {
    let source: CanvasImageSource = bitmap;
    let sourceWidth = bitmap.width;
    let sourceHeight = bitmap.height;

    while (sourceWidth * 2 < width && sourceHeight * 2 < height) {
        const nextWidth = sourceWidth * 2;
        const nextHeight = sourceHeight * 2;
        const next = drawResizeCanvas(source, sourceWidth, sourceHeight, nextWidth, nextHeight, "high");
        source = next;
        sourceWidth = nextWidth;
        sourceHeight = nextHeight;
    }

    const finalCanvas = drawResizeCanvas(source, sourceWidth, sourceHeight, width, height, "high");
    const blob = await finalCanvas.convertToBlob({ type: "image/png" });
    return blobToDataUrl(blob);
}

export function resolveUpscaleSize(width: number, height: number, targetLongEdge: number) {
    const longEdge = Math.max(1, width, height);
    const target = Math.min(MAX_UPSCALE_LONG_EDGE, Math.max(1, Math.round(targetLongEdge)));
    const scale = target / longEdge;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function processCrop(bitmap: ImageBitmap, crop?: ImageCropRect): Promise<string> {
    if (crop) {
        return drawCropOffscreen(
            bitmap,
            Math.floor(crop.x * bitmap.width),
            Math.floor(crop.y * bitmap.height),
            Math.ceil(crop.width * bitmap.width),
            Math.ceil(crop.height * bitmap.height)
        );
    }
    const size = Math.min(bitmap.width, bitmap.height);
    const sx = Math.max(0, Math.floor((bitmap.width - size) / 2));
    const sy = Math.max(0, Math.floor((bitmap.height - size) / 2));
    return drawCropOffscreen(bitmap, sx, sy, size, size);
}

export async function processSplit(bitmap: ImageBitmap, params: ImageSplitParams): Promise<ImageSplitPiece[]> {
    const xCuts = buildSplitCuts(params.verticalLines, bitmap.width, Math.max(1, Math.floor(params.columns)));
    const yCuts = buildSplitCuts(params.horizontalLines, bitmap.height, Math.max(1, Math.floor(params.rows)));
    const pieces: ImageSplitPiece[] = [];

    for (let row = 0; row < yCuts.length - 1; row += 1) {
        const sy = yCuts[row] ?? 0;
        const sh = (yCuts[row + 1] ?? sy) - sy;
        for (let column = 0; column < xCuts.length - 1; column += 1) {
            const sx = xCuts[column] ?? 0;
            const sw = (xCuts[column + 1] ?? sx) - sx;
            const dataUrl = await drawCropOffscreen(bitmap, sx, sy, sw, sh);
            pieces.push({ row, column, dataUrl });
        }
    }

    return pieces;
}

export async function processUpscale(bitmap: ImageBitmap, params: ImageUpscaleParams): Promise<string> {
    const { width, height } = resolveUpscaleSize(bitmap.width, bitmap.height, params.targetLongEdge);
    if (params.algorithm === "high") {
        return drawStepUpscale(bitmap, width, height);
    }
    const resizedCanvas = drawResizeCanvas(bitmap, bitmap.width, bitmap.height, width, height, params.algorithm);
    const blob = await resizedCanvas.convertToBlob({ type: "image/png" });
    return blobToDataUrl(blob);
}

if (typeof self !== "undefined" && typeof self.postMessage === "function") {
    self.onmessage = async (event: MessageEvent<ImageWorkerRequest>) => {
        const msg = event.data;
        if (!msg?.id) return;
        let bitmap: ImageBitmap | null = null;
        try {
            bitmap = await loadBitmap(msg.dataUrl);
            let result: string | ImageSplitPiece[];
            if (msg.type === "crop") {
                result = await processCrop(bitmap, msg.crop);
            } else if (msg.type === "split") {
                result = await processSplit(bitmap, msg.params);
            } else if (msg.type === "upscale") {
                result = await processUpscale(bitmap, msg.params);
            } else {
                throw new Error(`Unknown worker operation type: ${(msg as { type: string }).type}`);
            }
            self.postMessage({ id: msg.id, success: true, result } satisfies ImageWorkerResponse);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            self.postMessage({ id: msg.id, success: false, error: message } satisfies ImageWorkerResponse);
        } finally {
            bitmap?.close();
        }
    };
}
