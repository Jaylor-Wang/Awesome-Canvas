import axios from "axios";
import { resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import { buildImageReferencePromptText } from "@/lib/image-reference-prompt";
import { dataUrlToFile } from "@/lib/image-utils";
import { imageToDataUrl } from "@/services/image-storage";
import { type AiTextMessage, GenerationError, type GenerationParams, type GeneratedImage, type ImageGenerationAdapter, type RequestOptions, type TextGenerationParams } from "./base";
import { aiApiUrl, aiHeaders, normalizeBackground, normalizeQuality, parseImagePayload, readAxiosError, resolveRequestSize, withSystemPrompt, type ImageApiResponse, apiText } from "./utils";

const IMAGE_OUTPUT_FORMAT = "png";
const IMAGE_REQUEST_TIMEOUT_MS = 10 * 60_000;

/**
 * OpenAI-compatible protocol adapter.
 * Handles standard OpenAI API and compatible services.
 */
export class OpenAIAdapter implements ImageGenerationAdapter {
    canHandle(config: AiConfig): boolean {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        return !requestConfig.apiFormat || requestConfig.apiFormat === "openai";
    }

    async generateImages(config: AiConfig, prompt: string, params: GenerationParams, options?: RequestOptions): Promise<GeneratedImage[]> {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        const n = params.count;
        const quality = normalizeQuality(params.quality);
        const requestSize = resolveRequestSize(quality, params.size);
        const background = normalizeBackground(params.background);

        try {
            const response = await axios.post<ImageApiResponse>(
                aiApiUrl(requestConfig, "/images/generations"),
                {
                    model: requestConfig.model,
                    prompt: withSystemPrompt(requestConfig, prompt),
                    n,
                    ...(quality ? { quality } : {}),
                    ...(requestSize ? { size: requestSize } : {}),
                    ...(background ? { background } : {}),
                    ...(/gpt-image/.test(requestConfig.model) ? {} : { response_format: "b64_json" }),
                    output_format: IMAGE_OUTPUT_FORMAT,
                },
                {
                    headers: aiHeaders(requestConfig, "application/json"),
                    signal: options?.signal,
                    timeout: IMAGE_REQUEST_TIMEOUT_MS,
                },
            );
            return await parseImagePayload(response.data);
        } catch (error) {
            throw new GenerationError(readAxiosError(error, apiText("requestFailed")));
        }
    }

    async editImages(config: AiConfig, prompt: string, references: ReferenceImage[], params: GenerationParams, options?: RequestOptions): Promise<GeneratedImage[]> {
        const requestConfig = resolveModelRequestConfig(config, config.model || config.imageModel);
        const n = params.count;
        const requestPrompt = buildImageReferencePromptText(prompt, references);
        const quality = normalizeQuality(params.quality);
        const requestSize = resolveRequestSize(quality, params.size);
        const background = normalizeBackground(params.background);

        const formData = new FormData();
        formData.set("model", requestConfig.model);
        formData.set("prompt", withSystemPrompt(requestConfig, requestPrompt));
        formData.set("n", String(n));

        if (!/gpt-image/.test(requestConfig.model)) {
            formData.set("response_format", "b64_json");
        }
        formData.set("output_format", IMAGE_OUTPUT_FORMAT);
        if (quality) formData.set("quality", quality);
        if (requestSize) formData.set("size", requestSize);
        if (background) formData.set("background", background);

        const files = await Promise.all(references.map(async (image) => dataUrlToFile({ ...image, dataUrl: await imageToDataUrl(image) })));
        const imageField = files.length > 1 ? "image[]" : "image";
        for (const file of files) {
            formData.append(imageField, file);
        }

        try {
            const response = await axios.post<ImageApiResponse>(aiApiUrl(requestConfig, "/images/edits"), formData, {
                headers: aiHeaders(requestConfig),
                signal: options?.signal,
                timeout: IMAGE_REQUEST_TIMEOUT_MS,
            });
            return await parseImagePayload(response.data);
        } catch (error) {
            throw new GenerationError(readAxiosError(error, apiText("requestFailed")));
        }
    }

    async askImageQuestion(config: AiConfig, _messages: AiTextMessage[], _params: TextGenerationParams, _options?: RequestOptions): Promise<string> {
        throw new GenerationError(`${config.model}: askImageQuestion not implemented for OpenAI adapter`);
    }
}
