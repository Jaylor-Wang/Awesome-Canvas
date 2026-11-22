import { create } from "zustand";
import type { Position, SelectionBox } from "@/types/canvas";

const INITIAL_MOUSE_WORLD: Position = { x: 0, y: 0 };

type CanvasUiStore = {
    editingProjectId: string | null;
    editingProjectTitle: string;
    selectedProjectIds: string[];
    deleteProjectIds: string[];
    /** High-frequency pointer/marquee transient state isolated from top-level canvas page React state. */
    mouseWorld: Position;
    selectionBox: SelectionBox | null;
    startEditingProject: (id: string, title: string) => void;
    setEditingProjectTitle: (title: string) => void;
    stopEditingProject: () => void;
    toggleSelectedProjectId: (id: string, selected: boolean) => void;
    setDeleteProjectIds: (ids: string[]) => void;
    removeSelectedProjectIds: (ids: string[]) => void;
    setMouseWorld: (pos: Position) => void;
    setSelectionBox: (box: SelectionBox | null) => void;
    resetInteractionState: () => void;
};

export const useCanvasUiStore = create<CanvasUiStore>((set) => ({
    editingProjectId: null,
    editingProjectTitle: "",
    selectedProjectIds: [],
    deleteProjectIds: [],
    mouseWorld: INITIAL_MOUSE_WORLD,
    selectionBox: null,
    startEditingProject: (editingProjectId, editingProjectTitle) => set({ editingProjectId, editingProjectTitle }),
    setEditingProjectTitle: (editingProjectTitle) => set({ editingProjectTitle }),
    stopEditingProject: () => set({ editingProjectId: null }),
    toggleSelectedProjectId: (id, selected) => set((state) => ({ selectedProjectIds: selected ? [...new Set([...state.selectedProjectIds, id])] : state.selectedProjectIds.filter((item) => item !== id) })),
    setDeleteProjectIds: (deleteProjectIds) => set({ deleteProjectIds }),
    removeSelectedProjectIds: (ids) => set((state) => ({ selectedProjectIds: state.selectedProjectIds.filter((id) => !ids.includes(id)) })),
    setMouseWorld: (mouseWorld) => set({ mouseWorld }),
    setSelectionBox: (selectionBox) => set({ selectionBox }),
    resetInteractionState: () => set({ mouseWorld: INITIAL_MOUSE_WORLD, selectionBox: null }),
}));
