import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Track } from "../../types";
import { hasConfiguredAiProvider, queryAiJson, resolveSuggestionsToTracks } from "../aiRecs";
import { storage } from "../persist";
import { hiddenNow, useHomeEngagement } from "../../stores/homeEngagement";
import { useSettings } from "../../stores/settings";
import type { TasteProfile } from "./profile";

const CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const MANUAL_REFRESH_COOLDOWN_MS = 45_000;

export interface CuratedHomePicks {
  headline: string;
  subtitle: string;
  songs: Track[];
  cachedAt: number;
}

interface CuratedCacheEntry extends CuratedHomePicks {
  bucketKey: string;
}

interface AIHomePicksState {
  entries: Record<string, CuratedCacheEntry>;
  version: number;
  put(entry: CuratedCacheEntry): void;
}

export const useAIHomePicks = create<AIHomePicksState>()(
  persist(
    (set, get) => ({
      entries: {},
      version: 0,
      put(entry) {
        const entries = { ...get().entries, [entry.bucketKey]: entry };
        const keys = Object.keys(entries);
        for (const key of keys.slice(0, Math.max(0, keys.length - 24))) delete entries[key];
        set({ entries, version: get().version + 1 });
      },
    }),
    {
      name: "ai-home-picks",
      storage: createJSONStorage(() => storage),
      version: 2,
      migrate: () => ({ entries: {}, version: 0 }),
    }
  )
);

const inflight = new Map<string, Promise<CuratedHomePicks | null>>();
const manualRefreshAt = new Map<string, number>();

function dayPeriod(now: Date): string {
  const hour = now.getHours();
  return hour >= 5 && hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 22 ? "evening" : "late night";
}

function usable(entry: CuratedCacheEntry | undefined): entry is CuratedCacheEntry {
  return !!entry && Date.now() - entry.cachedAt < CACHE_TTL_MS;
}

export function compactTasteSummary(profile: { artists?: readonly { name: string }[] }): {
  genres: string[];
  artists: { name: string; affinity: "strong" | "medium" | "light" }[];
} {
  const artists = (profile.artists ?? [])
    .slice(0, 12)
    .map((artist) => artist.name.trim())
    .filter(Boolean);
  const tierSize = Math.max(1, Math.ceil(artists.length / 3));
  return {
    genres: [],
    artists: artists.map((name, index) => ({
      name,
      affinity: index < tierSize ? "strong" : index < tierSize * 2 ? "medium" : "light",
    })),
  };
}

export async function curateHomePicks(
  profile: TasteProfile,
  opts: { force?: boolean } = {}
): Promise<CuratedHomePicks | null> {
  const settings = useSettings.getState();
  if (!settings.aiHomeRecs || !hasConfiguredAiProvider() || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;

  const now = new Date();
  const language = settings.matchLanguage || "any";
  const bucketKey = `${profile.signature}::${dayPeriod(now)}::${language}`;
  const cached = useAIHomePicks.getState().entries[bucketKey];
  if (usable(cached) && !opts.force) return cached;
  const lastManual = manualRefreshAt.get(bucketKey) ?? 0;
  if (opts.force && Date.now() - lastManual < MANUAL_REFRESH_COOLDOWN_MS) return usable(cached) ? cached : null;
  const pending = inflight.get(bucketKey);
  if (pending) return pending;
  if (opts.force) manualRefreshAt.set(bucketKey, Date.now());

  const engagement = useHomeEngagement.getState();
  const hidden = hiddenNow(engagement.hiddenTracks, Date.now());
  const excludedIds = new Set(hidden);
  if (settings.dontRepeatSuggestions) {
    profile.playedTrackIds.forEach((id) => excludedIds.add(id));
    profile.recentlyPlayed.forEach((track) => excludedIds.add(track.id));
    profile.liked.forEach((track) => excludedIds.add(track.id));
  }
  const prompt = JSON.stringify({
    timeOfDay: dayPeriod(now),
    language: language === "any" ? null : language,
    taste: {
      ...compactTasteSummary(profile),
      likedSongs: profile.liked.slice(0, 6).map(({ title, artist }) => ({ title, artist })),
      searchInterests: profile.searches.slice(0, 5),
    },
    recentlyPlayedToAvoid: profile.recentlyPlayed.slice(0, 10).map(({ title, artist }) => ({ title, artist })),
    count: 8,
  });

  const task = (async (): Promise<CuratedHomePicks | null> => {
    try {
      const result = await queryAiJson<{
        headline?: unknown;
        subtitle?: unknown;
        songs?: unknown;
      }>("You are GAAN's personal music curator. Use the listener signals to make varied, specific suggestions; do not repeat recently played songs. Return valid JSON only with headline, subtitle, and a songs array containing title, artist, reason, and mood.", prompt);
      if (!result || !Array.isArray(result.songs)) return null;
      const suggestions = result.songs.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const suggestion = item as Record<string, unknown>;
        const title = String(suggestion.title ?? "").trim();
        const artist = String(suggestion.artist ?? "").trim();
        return title && artist ? [{ title, artist, reason: String(suggestion.reason ?? ""), mood: String(suggestion.mood ?? "") }] : [];
      });
      const songs = await resolveSuggestionsToTracks(suggestions, excludedIds);
      if (!songs.length) return null;
      const entry: CuratedCacheEntry = {
        bucketKey,
        headline: typeof result.headline === "string" && result.headline.trim() ? result.headline.trim() : "Picked for you",
        subtitle: typeof result.subtitle === "string" ? result.subtitle.trim() : "",
        songs,
        cachedAt: Date.now(),
      };
      useAIHomePicks.getState().put(entry);
      return entry;
    } catch (error) {
      console.warn("[GAAN][AI] Home curation failed:", error);
      return null;
    }
  })().finally(() => inflight.delete(bucketKey));
  inflight.set(bucketKey, task);
  return task;
}

export function currentHomePicks(profile: TasteProfile): CuratedHomePicks | null {
  if (!useSettings.getState().aiHomeRecs || !hasConfiguredAiProvider()) return null;
  const language = useSettings.getState().matchLanguage || "any";
  const key = `${profile.signature}::${dayPeriod(new Date())}::${language}`;
  const entry = useAIHomePicks.getState().entries[key];
  return usable(entry) ? entry : null;
}
