import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";

export type ThemeName = "light" | "dark";

type ThemeStore = {
    theme: ThemeName;
    setTheme: (theme: ThemeName) => void;
};

export const useThemeStore = create<ThemeStore>()(
    devtools(
        persist(
            (set) => ({
                theme: "light",
                setTheme: (theme) => set({ theme }),
            }),
            { name: "infinite-canvas:theme_store" },
        ),
        { name: "ThemeStore", enabled: import.meta.env.DEV },
    ),
);
