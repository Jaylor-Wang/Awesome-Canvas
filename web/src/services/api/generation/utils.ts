import { imageSizePresets } from "@/lib/media-size";
import i18n from "@/i18n";

const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);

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

export function normalizeQuality(quality: string) {
  const value = quality.trim().toLowerCase();
  const QUALITY_ALIASES: Record<string, string> = { sd: "standard", "1k": "low", "2k": "medium", "4k": "high" };
  const normalized = QUALITY_ALIASES[value] || value;
  return QUALITY_BASE[normalized] ? normalized : undefined;
}

/** Only "transparent" is forwarded; any other value (incl. empty) means keep the default opaque background. */
export function normalizeBackground(background: string | undefined) {
  return background?.trim().toLowerCase() === "transparent" ? "transparent" : undefined;
}

export function resolveRequestSize(quality: string | undefined, size: string) {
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
  if (pixels < IMAGE_MIN_PIXELS || pixels > IMAGE_MAX_PIXELS) throw new Error(apiText("imagePixelLimit"));
}

/** Map "quality + ratio" to an explicit pixel dimension like "3840x2160". */
function resolveSize(quality: string | undefined, ratio: string): string {
  const parsedRatio = parseImageRatio(ratio);
  const scale = quality === "high" ? "4k" : quality === "medium" || quality === "hd" ? "2k" : "1k";
  const preset = imageSizePresets[scale][ratio];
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

export function withSystemPrompt(prompt: string, systemPrompt: string) {
  const system = systemPrompt.trim();
  return system ? `${system}\n\n${prompt}` : prompt;
}

const IMAGE_MAX_RATIO = 8;

export function parseRatioValue(value: string) {
  const parts = value.split(":");
  if (parts.length !== 2) throw new Error(apiText("invalidImageSizeFormat"));
  const w = Number(parts[0]);
  const h = Number(parts[1]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) throw new Error(apiText("positiveImageRatio"));
  return { width: w, height: h };
}

export function parseImageRatio(value: string) {
  const ratio = parseRatioValue(value);
  if (Math.max(ratio.width, ratio.height) / Math.min(ratio.width, ratio.height) > IMAGE_MAX_RATIO) throw new Error(apiText("imageRatioLimit"));
  return ratio;
}

export function parseImageDimensions(value: string) {
  const match = value.match(/^(\d+)x(\d+)$/i);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}
