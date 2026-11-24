export type ReferenceImageRole = "general" | "character" | "style" | "first_frame" | "last_frame";

export type ReferenceImage = {
    id: string;
    name: string;
    type: string;
    dataUrl: string;
    url?: string;
    storageKey?: string;
    role?: ReferenceImageRole;
};
