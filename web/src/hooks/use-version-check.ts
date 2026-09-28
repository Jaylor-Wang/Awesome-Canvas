import { useCallback, useEffect, useState } from "react";
import { App } from "antd";
import { useTranslation } from "react-i18next";
import { APP_VERSION, GITHUB_RELEASES_URL, GITHUB_REPO_URL } from "@/constant/env";

const FALLBACK_CANDIDATE_URLS = ["https://raw.githubusercontent.com/Jaylor-Wang/Awesome-Canvas/main/VERSION", "https://api.github.com/repos/Jaylor-Wang/Awesome-Canvas/releases/latest", "/VERSION"];

async function fetchWithTimeout(url: string, timeoutMs = 4000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { signal: controller.signal });
        const text = await response.text();
        return { ok: response.ok, status: response.status, text };
    } catch {
        return { ok: false, status: 0, text: "" };
    } finally {
        clearTimeout(timer);
    }
}

async function resolveLatestVersion(defaultVersion: string): Promise<string> {
    const customUrl = import.meta.env.VITE_VERSION_CHECK_URL;
    const urls = customUrl ? [customUrl] : FALLBACK_CANDIDATE_URLS;
    for (const url of urls) {
        const { ok, text } = await fetchWithTimeout(url);
        if (ok && text.trim()) {
            if (url.includes("api.github.com")) {
                try {
                    const data = JSON.parse(text);
                    const tag = data.tag_name || data.name;
                    if (tag && typeof tag === "string") return tag.trim();
                } catch {
                    // Ignore json parsing error
                }
            } else {
                return text.trim();
            }
        }
    }
    return defaultVersion;
}

function toVersionParts(version: string) {
    const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return match ? match.slice(1).map(Number) : null;
}

function isNewerVersion(latestVersion: string, currentVersion: string) {
    const latest = toVersionParts(latestVersion);
    const current = toVersionParts(currentVersion);
    if (!latest || !current) return false;
    return latest.some((value, index) => value > (current[index] ?? 0) && latest.slice(0, index).every((part, prevIndex) => part === current[prevIndex]));
}
export function useVersionCheck() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [latestVersion, setLatestVersion] = useState(APP_VERSION);
    const [checking, setChecking] = useState(false);
    const [open, setOpen] = useState(false);
    const hasNewVersion = isNewerVersion(latestVersion, APP_VERSION);

    const checkLatestRelease = useCallback(
        async (showMessage = false) => {
            setChecking(true);
            try {
                const version = await resolveLatestVersion(APP_VERSION);
                setLatestVersion(version);
                if (showMessage) {
                    if (isNewerVersion(version, APP_VERSION)) {
                        message.info(`${t("version.hasNew")}: ${version}`);
                    } else {
                        message.success(t("version.alreadyLatest"));
                    }
                }
                return true;
            } catch {
                setLatestVersion(APP_VERSION);
                if (showMessage) {
                    message.success(t("version.alreadyLatest"));
                }
                return true;
            } finally {
                setChecking(false);
            }
        },
        [message, t],
    );
    useEffect(() => {
        void checkLatestRelease(false);
    }, [checkLatestRelease]);

    const openReleaseModal = useCallback(() => {
        setOpen(true);
        void checkLatestRelease(false);
    }, [checkLatestRelease]);

    return {
        open,
        setOpen,
        openReleaseModal,
        latestVersion,
        checking,
        hasNewVersion,
        checkLatestRelease,
        repoUrl: GITHUB_REPO_URL,
        releasesUrl: GITHUB_RELEASES_URL,
    };
}
