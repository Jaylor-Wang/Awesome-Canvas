import axios from "axios";
import { nanoid } from "nanoid";

import { resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import { imageToDataUrl } from "@/services/image-storage";
import { type AiTextMessage, GenerationError, type GenerationParams, type GeneratedImage, type ImageGenerationAdapter, type RequestOptions, type TextGenerationParams } from "./base";
import { apiText, readAxiosError, parseImageDimensions, parseRatioValue } from "./utils";

const IMAGE_REQUEST_TIMEOUT_MS = 10 * 60_000;

type GeminiPart = {
    text?: string;
    inlineData?: { mimeType?: string; data?: string };
    inline_data?: { mime_type?: string; mimeType?: string; data?: string };
    fileData?: { mimeType?: string; fileUri?: string };
    functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
    functionResponse?: { id?: string; name?: string; response?: Record<string, unknown> };
    thoughtSignature?: string;
    thought_signature?: string;
};

type GeminiPayload = {
    candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
    models?: Array<{ name?: string }>;
    error?: { message?: string };
    promptFeedback?: { blockReason?: string };
};

const GEMINI_IMAGE_SIZE_BY_QUALITY: Record<string, string> = {
    low: "512",
    medium: "1K",
    high: "2K",
    ultra: "4K",
};

const GEMINI_SUPPORTED_RATIOS = ["1:1", "3:4", "4:3", "9:16", "16:9"];

function closestGeminiAspectRatio(value: string) {
    const current = parseRatioValue(value);
    const target = current.width / current.height;
    return GEMINI_SUPPORTED_RATIOS.reduce((best, item) => {
        const bestRatio = parseRatioValue(best);
        return Math.abs(current.width / current.height - target) < Math.abs(bestRatio.width / bestRatio.height - target) ? item : best;
    });
}

function geminiApiUrl(config: AiConfig, action: string): string {
    const base = config.baseUrl || "https://generativelanguage.googleapis.com";
    const model = config.model;
    return `${base}/v1beta/models/${model}:${action}?key=${config.apiKey}`;
}

function geminiHeaders(_config: AiConfig): Record<string, string> {
    return { "content-type": "application/json" };
}

function validateGeminiPayload(payload: GeminiPayload) {
    if (payload.error?.message) throw new Error(payload.error.message);
    if (payload.promptFeedback?.blockReason) {
        throw new Error(apiText("geminiRejected", { reason: payload.promptFeedback.blockReason }));
    }
}

function toGeminiImagePart(dataUrl: string): GeminiPart {
    const match = dataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
    if (!match) throw new Error(apiText("invalidImageFormat"));
    return { inlineData: { mimeType: match[1], data: match[2] } };
}

function resolveGeminiImageSize(quality: string | undefined, dimensions: { width: number; height: number } | null): string | undefined {
    if (quality && GEMINI_IMAGE_SIZE_BY_QUALITY[quality]) {
        return GEMINI_IMAGE_SIZE_BY_QUALITY[quality];
    }
    if (!dimensions) return undefined;
    const edge = Math.max(dimensions.width, dimensions.height);
    if (edge <= 768) return "512";
    if (edge <= 1536) return "1K";
    if (edge <= 3072) return "2K";
    return "4K";
}

function supportsGeminiImageSize(model: string): boolean {
    const value = model.toLowerCase();
    return value.includes("gemini-3") || value.includes("3.1") || value.includes("3-pro");
}

function resolveGeminiImageConfig(config: AiConfig, params: GenerationParams) {
    const value = (params.size || "").trim();
    const dimensions = parseImageDimensions(value);
    const ratio = dimensions ? `${dimensions.width}:${dimensions.height}` : value;
    const aspectRatio = value && value.toLowerCase() !== "auto" ? closestGeminiAspectRatio(ratio) : undefined;
    const imageSize = supportsGeminiImageSize(config.model || config.imageModel || "") ? resolveGeminiImageSize(params.quality, dimensions) : undefined;
    const image = {
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(imageSize ? { imageSize } : {}),
    };
    return Object.keys(image).length ? { imageConfig: image } : {};
}

function parseGeminiImagePayload(payload: GeminiPayload): GeneratedImage[] {
    validateGeminiPayload(payload);
    const images =
        payload.candidates
            ?.flatMap((candidate) => candidate.content?.parts || [])
            .map((part) => {
                const inlineData =
                    part.inlineData ||
                    (part.inline_data
                        ? {
                              mimeType: part.inline_data.mimeType || part.inline_data.mime_type,
                              data: part.inline_data.data,
                          }
                        : undefined);
                if (inlineData?.data) {
                    return `data:${inlineData.mimeType || "image/png"};base64,${inlineData.data}`;
                }
                return part.fileData?.fileUri || null;
            })
            .filter((value): value is string => Boolean(value))
            .map((dataUrl) => ({ id: nanoid(), dataUrl })) || [];
    if (!images.length) throw new Error(apiText("geminiNoImage"));
    return images;
}

/**
 * Gemini protocol adapter.
 * Handles Google Gemini API for image and text generation.
 */
export class GeminiAdapter implements ImageGenerationAdapter {
    canHandle(config: AiConfig): boolean {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        return requestConfig.apiFormat === "gemini";
    }

    async generateImages(config: AiConfig, prompt: string, params: GenerationParams, options?: RequestOptions): Promise<GeneratedImage[]> {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        const requests = Array.from({ length: params.count }, () => this.generateImagesOnce(requestConfig, prompt, [], params, options));
        return (await Promise.all(requests)).flat();
    }

    async editImages(config: AiConfig, prompt: string, references: ReferenceImage[], params: GenerationParams, options?: RequestOptions): Promise<GeneratedImage[]> {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        const requests = Array.from({ length: params.count }, () => this.generateImagesOnce(requestConfig, prompt, references, params, options));
        return (await Promise.all(requests)).flat();
    }

    private async generateImagesOnce(config: AiConfig, prompt: string, references: ReferenceImage[], params: GenerationParams, options?: RequestOptions): Promise<GeneratedImage[]> {
        const parts: GeminiPart[] = [{ text: prompt }];
        for (const image of references) {
            parts.push(toGeminiImagePart(await imageToDataUrl(image)));
        }

        try {
            const response = await axios.post<GeminiPayload>(
                geminiApiUrl(config, "generateContent"),
                {
                    contents: [{ role: "user", parts }],
                    generationConfig: {
                        responseModalities: ["TEXT", "IMAGE"],
                        ...resolveGeminiImageConfig(config, params),
                    },
                },
                {
                    headers: geminiHeaders(config),
                    signal: options?.signal,
                    timeout: IMAGE_REQUEST_TIMEOUT_MS,
                },
            );
            return parseGeminiImagePayload(response.data);
        } catch (error) {
            throw new GenerationError(readAxiosError(error, apiText("requestFailed")));
        }
    }

    async askImageQuestion(config: AiConfig, _messages: AiTextMessage[], _params: TextGenerationParams, _options?: RequestOptions): Promise<string> {
        throw new GenerationError(`${config.model}: askImageQuestion not implemented for Gemini adapter`);
    }
}
