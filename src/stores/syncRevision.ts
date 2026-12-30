/** Reactive revision counters bumped when synced stores or listening stats update. */
import { create } from "zustand";

interface SyncRevisionState {
  statsRevision: number;
  libraryRevision: number;
  bumpStats: () => void;
  bumpLibrary: () => void;
}

export const useSyncRevision = create<SyncRevisionState>((set) => ({
  statsRevision: 0,
  libraryRevision: 0,
  bumpStats: () => set((s) => ({ statsRevision: s.statsRevision + 1 })),
  bumpLibrary: () => set((s) => ({ libraryRevision: s.libraryRevision + 1 })),
}));
