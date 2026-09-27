import type { CSSProperties } from "react";
import { GithubOutlined } from "@ant-design/icons";
import { Modal } from "antd";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { APP_VERSION } from "@/constant/env";
import { useVersionCheck } from "@/hooks/use-version-check";

type VersionReleaseModalProps = {
    className?: string;
    style?: CSSProperties;
};

export function VersionReleaseModal({ className, style }: VersionReleaseModalProps) {
    const { t } = useTranslation();
    const { open, setOpen, openReleaseModal, latestVersion, checking, hasNewVersion, checkLatestRelease, repoUrl, releasesUrl } = useVersionCheck();

    return (
        <>
            <button
                type="button"
                className={className || "shrink-0 cursor-pointer text-xs font-medium text-stone-500 transition hover:text-stone-950 dark:text-stone-400 dark:hover:text-white"}
                style={style}
                onClick={openReleaseModal}
                title={t("version.viewUpdates")}
            >
                <span className="relative inline-flex">
                    {APP_VERSION}
                    {hasNewVersion ? <span className="absolute -right-1.5 -top-1 size-1.5 rounded-full bg-emerald-500" /> : null}
                </span>
            </button>
            <Modal title={t("version.title")} open={open} width={440} centered footer={null} onCancel={() => setOpen(false)}>
                <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                        <div className="text-xs text-stone-500 dark:text-stone-400">{t("version.currentVersion")}</div>
                        <div className="mt-1 text-base font-semibold text-stone-950 dark:text-stone-100">{APP_VERSION}</div>
                    </div>
                    <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                        <div className="flex items-center justify-between gap-2">
                            <div className="text-xs text-stone-500 dark:text-stone-400">{t("version.latestVersion")}</div>
                            <button
                                type="button"
                                disabled={checking}
                                className="cursor-pointer bg-transparent p-0 text-[11px] font-normal text-stone-400 underline-offset-2 transition hover:text-stone-700 hover:underline disabled:opacity-50 dark:text-stone-500 dark:hover:text-stone-300"
                                onClick={() => void checkLatestRelease(true)}
                            >
                                {t(checking ? "version.checking" : "version.checkUpdates")}
                            </button>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                            <span className="text-base font-semibold text-stone-950 dark:text-stone-100">{latestVersion}</span>
                            {hasNewVersion ? (
                                <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                    {t("version.hasNew")}
                                </span>
                            ) : null}
                        </div>
                    </div>
                </div>

                {hasNewVersion ? (
                    <a
                        href={releasesUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs font-medium text-emerald-600 transition hover:bg-emerald-500/10 dark:text-emerald-400"
                    >
                        <span>{t("version.newVersionHint")}</span>
                        <ExternalLink className="size-3.5 shrink-0" />
                    </a>
                ) : null}

                <div className="mt-4 grid grid-cols-2 gap-2.5 pt-1">
                    <a
                        href={repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-center gap-2 rounded-lg border border-stone-200 py-2 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-950 dark:border-stone-800 dark:text-stone-300 dark:hover:bg-stone-800/60 dark:hover:text-white"
                    >
                        <GithubOutlined className="text-sm" />
                        <span>{t("version.viewOnGithub")}</span>
                        <ExternalLink className="size-3 opacity-50" />
                    </a>
                    <a
                        href={releasesUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-stone-200 py-2 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-950 dark:border-stone-800 dark:text-stone-300 dark:hover:bg-stone-800/60 dark:hover:text-white"
                    >
                        <span>{t("version.viewReleases")}</span>
                        <ExternalLink className="size-3 opacity-50" />
                    </a>
                </div>
            </Modal>
        </>
    );
}
