import { useCallback, useEffect, useState } from "react";
import { App } from "antd";
import { useTranslation } from "react-i18next";
import { APP_VERSION, GITHUB_RELEASES_URL, GITHUB_REPO_URL } from "@/constant/env";

const latestVersionUrl = "https://raw.githubusercontent.com/Jaylor-Wang/Awesome-Canvas/main/VERSION";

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
                const response = await fetch(latestVersionUrl);
                if (!response.ok) throw new Error(t("version.readFailed"));
                const version = (await response.text()).trim() || APP_VERSION;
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
                if (showMessage) message.error(t("version.updateFailed"));
                return false;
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
