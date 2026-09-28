import axios from "axios";
import { nanoid } from "nanoid";
import { imageSizePresets } from "@/lib/media-size";
import { buildApiUrl, type AiConfig } from "@/stores/use-config-store";
import type { GeneratedImage } from "./base";
import i18n from "@/i18n";

export const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);
export type RequestOptions = { signal?: AbortSignal };

const QUALITY_BASE: Record<string, number> = {
  low: 1024,
  medium: 2048,
  high: 4096,
  standard: 1024,
  hd: 2048,
};

const IMAGE_MIN_PIXELS = 262_144; // 512x512
const IMAGE_MAX_PIXELS = 16_777_216; // 4096x4096

export function normalizeQuality(quality: string | undefined) {
  if (quality === undefined) return undefined;
  const value = quality.trim().toLowerCase();
  if (!value) return "standard";
  const QUALITY_ALIASES: Record<string, string> = { sd: "standard", "1k": "low", "2k": "medium", "4k": "high" };
  const normalized = QUALITY_ALIASES[value] || value;
  return QUALITY_BASE[normalized] ? normalized : "standard";
}

export function normalizeBackground(background: string | undefined) {
  if (!background) return undefined;
  const value = background.trim().toLowerCase();
  if (value === "auto" || !value) return undefined;
  if (value === "transparent" || value === "white" || value === "black") return value;
  return undefined;
}

export function resolveRequestSize(quality: string | undefined, size: string | undefined) {
  if (!size) return undefined;
  const value = size.trim();
  if (!value || value.toLowerCase() === "auto") return undefined;
  const dimensions = parseImageDimensions(value);
  if (dimensions) {
    validateImageSize(dimensions.width, dimensions.height);
    return `${dimensions.width}x${dimensions.height}`;
  }
  if (value.includes(":")) return resolveSize(quality, value);
  throw new Error(apiText("invalidImageSizeFormat"));
}

export function validateImageSize(width: number, height: number) {
  if (width < 1 || height < 1) throw new Error(apiText("invalidImageSize"));
  if (width % 8 !== 0 || height % 8 !== 0) throw new Error(apiText("imageSizeMultiple"));
  const pixels = width * height;
  if (pixels < IMAGE_MIN_PIXELS || pixels > IMAGE_MAX_PIXELS) {
    throw new Error(`${apiText("imagePixelLimit")} (pixel limit: ${IMAGE_MIN_PIXELS} to ${IMAGE_MAX_PIXELS})`);
  }
}

/** Map "quality + ratio" to an explicit pixel dimension like "3840x2160". */
function resolveSize(quality: string | undefined, ratio: string): string {
  const parsedRatio = parseImageRatio(ratio);
  const scale = quality === "high" ? "4k" : quality === "medium" || quality === "hd" ? "2k" : "1k";
  const preset = imageSizePresets[scale]?.[ratio];
  if (preset) return preset;
  const basePixels = quality ? QUALITY_BASE[quality] : undefined;
  const isLandscape = parsedRatio.width >= parsedRatio.height;
  const longRatio = isLandscape ? parsedRatio.width / parsedRatio.height : parsedRatio.height / parsedRatio.width;
  let longSide: number;
  if (!basePixels) longSide = isLandscape ? 1920 : 1080;
  else if (longRatio <= 1.5) longSide = basePixels;
  else if (longRatio <= 2) longSide = Math.round(basePixels * 1.15);
  else if (longRatio <= 3) longSide = Math.round(basePixels * 1.3);
  else longSide = Math.round(basePixels * 1.5);
  longSide = Math.round(longSide / 8) * 8;
  const shortSide = Math.round((longSide / longRatio) / 8) * 8;
  const width = isLandscape ? longSide : shortSide;
  const height = isLandscape ? shortSide : longSide;
  validateImageSize(width, height);
  return `${width}x${height}`;
}

export function withSystemPrompt(configOrPrompt: { systemPrompt?: string } | string, promptOrSystem: string) {
  if (typeof configOrPrompt === "string") {
    const system = promptOrSystem.trim();
    return system ? `${system}\n\n${configOrPrompt}` : configOrPrompt;
  }
  const systemPrompt = (configOrPrompt.systemPrompt || "").trim();
  return systemPrompt ? `${systemPrompt}\n\n${promptOrSystem}` : promptOrSystem;
}

export function parseRatioValue(value: string) {
  const parts = value.split(":");
  const part0 = parts[0];
  const part1 = parts[1];
  if (!part0 || !part1 || parts.length !== 2) throw new Error(apiText("invalidImageSizeFormat"));
  const w = Number(part0);
  const h = Number(part1);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) throw new Error(apiText("positiveImageRatio"));
  return { width: w, height: h };
}

export function parseImageRatio(value: string) {
  if (value.includes("x")) {
    const dim = parseImageDimensions(value);
    if (dim) return dim;
  }
  const ratio = parseRatioValue(value);
  if (Math.max(ratio.width, ratio.height) / Math.min(ratio.width, ratio.height) > 3) {
    throw new Error(`${apiText("imageRatioLimit")} (ratio limit: 3:1)`);
  }
  return ratio;
}

export function parseImageDimensions(value: string) {
  const match = value.match(/^(\d+)x(\d+)$/i);
  if (!match?.[1] || !match?.[2]) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

export type ImageApiResponse = {
  data?: Array<Record<string, unknown>>;
  error?: { message?: string };
  code?: number;
  msg?: string;
  images?: Array<Record<string, unknown>>;
  results?: Array<Record<string, unknown>>;
};

export function resolveImageSource(item: Record<string, unknown>) {
  if (typeof item.b64_json === "string" && item.b64_json) {
    return `data:image/png;base64,${item.b64_json}`;
  }
  if (typeof item.url === "string" && item.url) {
    return item.url;
  }
  return null;
}

export function parseImagePayload(payload: ImageApiResponse): GeneratedImage[] {
  if (typeof payload.code === "number" && payload.code !== 0) {
    throw new Error(payload.msg || apiText("requestFailed"));
  }
  const imageList = payload.data
    || payload.images
    || payload.results
    || [];
  const images = imageList
    .map(resolveImageSource)
    .filter((value): value is string => Boolean(value))
    .map((dataUrl) => ({ id: nanoid(), dataUrl }));

  if (images.length === 0) {
    const rawKeys = Object.keys(payload).filter((k) => k !== "code" && k !== "msg" && k !== "error");
    throw new Error(rawKeys.length > 0
      ? apiText("unknownImageResponse", { fields: rawKeys.join(", ") })
      : apiText("noImageReturned"));
  }

  return images;
}

export function readApiErrorMessage(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      const inner = readApiErrorMessage(parsed) || value;
      if (inner === value && typeof parsed === "object" && Object.keys(parsed).length === 0) return "";
      return inner;
    } catch {
      if (/<[a-z][\s\S]*>/i.test(value)) return apiText("htmlError", { preview: `${value.slice(0, 80)}...` });
      return value;
    }
  }
  if (typeof value !== "object") return "";
  const payload = value as { msg?: unknown; message?: unknown; error?: unknown; detail?: unknown };
  const errorMsg =
    typeof payload.error === "string"
      ? payload.error
      : (payload.error as { message?: unknown })?.message;
  return (
    readApiErrorMessage(payload.msg) ||
    readApiErrorMessage(payload.message) ||
    readApiErrorMessage(errorMsg) ||
    readApiErrorMessage(payload.detail) ||
    ""
  );
}

export function readStatusError(status: number | undefined, fallback: string) {
  if (status === 401 || status === 403) return apiText("authenticationFailed");
  if (status === 429) return apiText("rateLimited");
  if (status === 404) return apiText("notFound");
  if (status === 502) return apiText("badGateway");
  if (status === 503) return apiText("serviceBusy");
  return status ? apiText("httpFailed", { status }) : fallback;
}

export function readAxiosError(error: unknown, fallback: string) {
  if (axios.isCancel(error)) return apiText("requestCanceled");
  if (axios.isAxiosError(error)) {
    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") return apiText("imageTimeout");
    if (!error.response && error.code === "ERR_NETWORK") return apiText("requestFailed");
    const responseData = error.response?.data;
    const apiMsg = readApiErrorMessage(responseData);
    if (apiMsg) return apiMsg;
    const statusMsg = readStatusError(error.response?.status, fallback);
    if (statusMsg) return statusMsg;
    return error.message || fallback;
  }
  if (error instanceof DOMException && error.name === "AbortError") return apiText("requestCanceled");
  return error instanceof Error ? readApiErrorMessage(error.message) || error.message : fallback;
}

export function aiApiUrl(config: Pick<AiConfig, "baseUrl">, path: string) {
  return buildApiUrl(config.baseUrl, path);
}

export function aiHeaders(config: { apiKey?: string; channelHeaders?: Record<string, string> }, contentType?: string) {
  return {
    Authorization: `Bearer ${config.apiKey || ""}`,
    ...(contentType ? { "Content-Type": contentType } : {}),
    ...(config.channelHeaders || {}),
  };
}
