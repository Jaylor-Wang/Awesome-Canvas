import { Images, Maximize2, Settings2, Terminal } from "lucide-react";

export const navigationTools = [
    {
        slug: "canvas",
        icon: Maximize2,
    },
    {
        slug: "assets",
        icon: Images,
    },
    {
        slug: "mcp",
        icon: Terminal,
    },
    {
        slug: "config",
        icon: Settings2,
    },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
