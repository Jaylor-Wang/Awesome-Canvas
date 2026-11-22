import { beforeEach, describe, expect, it, vi } from "vitest";

import { importAppConfig } from "@/services/config-file";
import { defaultChannels, useChannelStore } from "@/stores/use-channel-store";
import { useConfigStore } from "@/stores/use-config-store";
import { defaultModelConfig, useModelStore } from "@/stores/use-model-store";
import { defaultProxyConfig, useProxyStore } from "@/stores/use-proxy-store";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";
import { defaultWebdavSyncConfig, useWebdavStore } from "@/stores/use-webdav-store";

function makeJsonFile(payload: unknown): File {
    const text = JSON.stringify(payload);
    return {
        text: async () => text,
    } as unknown as File;
}

describe("importAppConfig", () => {
    beforeEach(() => {
        useChannelStore.getState().setChannels(defaultChannels);
        useModelStore.getState().setModelConfig(defaultModelConfig);
        useProxyStore.getState().updateProxyConfig(defaultProxyConfig);
        useWebdavStore.getState().setWebdavConfig(defaultWebdavSyncConfig);
        usePromptSourceStore.setState({ schedule: { intervalMinutes: 30, lastFetchedAt: "" } });
    });

    it("persists imported settings into every backing store and survives subsequent sub-store updates", async () => {
        const file = makeJsonFile({
            app: "awesome-canvas",
            version: 1,
            exportedAt: "2026-11-22T00:00:00.000Z",
            config: {
                ...defaultModelConfig,
                model: "custom::flux-pro",
                imageModel: "custom::flux-pro",
                proxyEnabled: true,
                proxyUrl: "http://127.0.0.1:24567",
                channels: [
                    {
                        id: "custom",
                        name: "Custom Provider",
                        baseUrl: "https://api.example.com",
                        apiKey: "sk-test-123",
                        apiFormat: "openai",
                        models: [{ name: "flux-pro", capability: "image" }],
                    },
                ],
            },
            webdav: {
                url: "https://dav.example.com/remote.php/dav/files/u",
                username: "alice",
                password: "secret",
                directory: "awesome-canvas",
                lastSyncedAt: "",
            },
            promptSources: {
                sources: [{ id: "custom-src", name: "Team Prompts", url: "https://prompts.example.com/list.json", enabled: true }],
                schedule: { intervalMinutes: 60, lastFetchedAt: "" },
            },
        });

        const imported = await importAppConfig(file);
        expect(imported).toBe(true);

        expect(useChannelStore.getState().channels[0]?.apiKey).toBe("sk-test-123");
        expect(useModelStore.getState().imageModel).toBe("custom::flux-pro");
        expect(useProxyStore.getState().proxyEnabled).toBe(true);
        expect(useProxyStore.getState().proxyUrl).toBe("http://127.0.0.1:24567");
        expect(useWebdavStore.getState().webdav.username).toBe("alice");
        expect(usePromptSourceStore.getState().schedule.intervalMinutes).toBe(60);

        // Mutating an unrelated sub-store must NOT revert imported channels/webdav/model settings.
        useProxyStore.getState().setProxyEnabled(false);
        expect(useConfigStore.getState().config.channels[0]?.apiKey).toBe("sk-test-123");
        expect(useConfigStore.getState().config.imageModel).toBe("custom::flux-pro");
        expect(useConfigStore.getState().webdav.username).toBe("alice");
    });

    it("gates files containing custom model scripts via confirmScripts callback", async () => {
        const file = makeJsonFile({
            app: "infinite-canvas",
            version: 1,
            exportedAt: "2026-11-22T00:00:00.000Z",
            config: {
                ...defaultModelConfig,
                channels: [
                    {
                        id: "scripted",
                        name: "Scripted Provider",
                        baseUrl: "https://api.example.com",
                        apiKey: "sk-scripted",
                        apiFormat: "openai",
                        models: [{ name: "custom-model", capability: "image", script: "return [];" }],
                    },
                ],
            },
            webdav: defaultWebdavSyncConfig,
            promptSources: { sources: [], schedule: { intervalMinutes: 30, lastFetchedAt: "" } },
        });

        const confirmScripts = vi.fn().mockResolvedValue(false);
        const cancelled = await importAppConfig(file, { confirmScripts });
        expect(cancelled).toBe(false);
        expect(confirmScripts).toHaveBeenCalledWith(["Scripted Provider / custom-model"]);
        // Backing store must remain untouched when cancelled.
        expect(useChannelStore.getState().channels[0]?.id).toBe("default");

        confirmScripts.mockResolvedValue(true);
        const confirmed = await importAppConfig(file, { confirmScripts });
        expect(confirmed).toBe(true);
        expect(useChannelStore.getState().channels[0]?.id).toBe("scripted");
    });

    it("rejects malformed or non-matching config files", async () => {
        await expect(importAppConfig(makeJsonFile({ app: "other", version: 1 }))).rejects.toThrow();
        await expect(importAppConfig({ text: async () => "{not json" } as unknown as File)).rejects.toThrow();
    });
});
