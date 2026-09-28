import type { AiConfig } from "@/stores/use-config-store";
import type { ImageGenerationAdapter } from "./base";
import { OpenAIAdapter } from "./openai-adapter";
import { GeminiAdapter } from "./gemini-adapter";

/**
 * Factory to select the appropriate generation adapter based on config.
 * Follows the strategy pattern for protocol-specific implementations.
 */
export class GenerationAdapterFactory {
  private adapters: ImageGenerationAdapter[] = [];

  /**
   * Register an adapter with the factory
   */
  register(adapter: ImageGenerationAdapter): void {
    this.adapters.push(adapter);
  }

  /**
   * Get the first adapter that can handle the given config
   */
  getAdapter(config: AiConfig): ImageGenerationAdapter {
    const adapter = this.adapters.find((a) => a.canHandle(config));
    if (!adapter) {
      throw new Error(`No adapter found for apiFormat: ${config.apiFormat || "openai"}`);
    }
    return adapter;
  }
}

/**
 * Singleton factory instance
 */
export const generationFactory = new GenerationAdapterFactory();

// Register built-in adapters
generationFactory.register(new OpenAIAdapter());
generationFactory.register(new GeminiAdapter());
