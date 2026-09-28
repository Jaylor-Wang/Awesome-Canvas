import type { AiConfig } from "@/stores/use-config-store";
import { normalizeQuality, normalizeBackground, resolveRequestSize, withSystemPrompt } from "./utils";

export type RequestOptions = { signal?: AbortSignal };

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
