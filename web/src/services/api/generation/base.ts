import type { AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import { normalizeQuality, normalizeBackground, resolveRequestSize, withSystemPrompt } from "./utils";

export type RequestOptions = { signal?: AbortSignal };

export type GeneratedImage = {
  id: string;
  dataUrl: string;
};

export type GenerationParams = {
  count: number;
  quality?: string;
  size?: string;
  background?: string;
};

export type AiTextMessage = {
  role: "system" | "user" | "assistant";
  content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
};

export class GenerationError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = "GenerationError";
  }
}

export interface TextGenerationParams {
  prompt: string;
  systemPrompt?: string;
}

export interface ImageGenerationParams extends TextGenerationParams {
  quality?: string;
  size?: string;
  background?: string;
  negativePrompt?: string;
}

export interface ImageGenerationAdapter {
  canHandle(config: AiConfig): boolean;
  generateImages(
    config: AiConfig,
    prompt: string,
    params: GenerationParams,
    options?: RequestOptions
  ): Promise<GeneratedImage[]>;
  editImages(
    config: AiConfig,
    prompt: string,
    references: ReferenceImage[],
    params: GenerationParams,
    options?: RequestOptions
  ): Promise<GeneratedImage[]>;
  askImageQuestion(
    config: AiConfig,
    messages: AiTextMessage[],
    params: TextGenerationParams,
    options?: RequestOptions
  ): Promise<string>;
}

export interface GenerationAdapter {
  canHandle(config: AiConfig): boolean;
  generateText(config: AiConfig, params: TextGenerationParams, options?: RequestOptions): Promise<string>;
  generateImage?(config: AiConfig, params: ImageGenerationParams, options?: RequestOptions): Promise<string>;
}

export function normalizeImageParams(params: ImageGenerationParams) {
  return {
    ...params,
    quality: params.quality ? normalizeQuality(params.quality) : undefined,
    background: normalizeBackground(params.background),
    size: params.size ? resolveRequestSize(params.quality, params.size) : undefined,
  };
}

export function buildPromptWithSystem(prompt: string, systemPrompt?: string) {
  return systemPrompt ? withSystemPrompt(prompt, systemPrompt) : prompt;
}
