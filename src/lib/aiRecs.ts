/**
 * AI Music Recommendations & Smart Queue Shuffle
 *
 * Provider requests go through the authenticated shared AI Edge Function.
 *
 * All suggestions resolve to playable Track objects via the native bridge.
 * If any tier fails or times out, the engine falls back gracefully without
 * crashing or interrupting playback.
 */

import { useSettings } from "../stores/settings";
import { usePlayer } from "../stores/player";
import { useUI } from "../stores/ui";
import { requireBridge } from "./bridge";
import { useSession } from "./session";
import type { Track } from "../types";

export interface AISongSuggestion {
  title: string;
  artist: string;
  reason?: string;
  mood?: string;
}

export function extractJsonPayload(text: string): unknown {
  const cleaned = text
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?\s*([\s\S]*?)```/gi, "$1")
    .trim();
  const candidates = [cleaned];
  for (let start = 0; start < cleaned.length; start++) {
    if (cleaned[start] !== "{" && cleaned[start] !== "[") continue;
    const stack: string[] = [];
    let quoted = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const char = cleaned[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
        continue;
      }
      if (char === '"') quoted = true;
      else if (char === "{" || char === "[") stack.push(char);
      else if (char === "}" || char === "]") {
        const opening = stack.pop();
        if ((char === "}" && opening !== "{") || (char === "]" && opening !== "[")) break;
        if (!stack.length) {
          candidates.push(cleaned.slice(start, i + 1));
          break;
        }
      }
    }
  }
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* try the next JSON-shaped region */ }
  }
  throw new Error("AI response did not contain valid JSON.");
}

export function hasConfiguredAiProvider(): boolean {
  return useSession.getState().mode === "account" && typeof window !== "undefined" && !!window.GAAN;
}

export async function queryAiJson<T = unknown>(
  systemPrompt: string,
  userPrompt: string,
  _opts: { timeoutMs?: number } = {}
): Promise<T | null> {
  if (!hasConfiguredAiProvider()) return null;
  try {
    return await window.GAAN!.aiQuery<T>(systemPrompt, userPrompt);
  } catch {
    // Home and queue recommendations retain their existing local fallbacks.
    return null;
  }
}

function songSuggestions(payload: unknown): AISongSuggestion[] {
  const items = Array.isArray(payload) ? payload :
    payload && typeof payload === "object" ? ((payload as Record<string, unknown>).songs ?? (payload as Record<string, unknown>).recommendations) : [];
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): AISongSuggestion[] => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    const title = String(entry.title ?? entry.song ?? "").trim();
    const artist = String(entry.artist ?? "").trim();
    return title && artist ? [{ title, artist, reason: String(entry.reason ?? "").trim(), mood: String(entry.mood ?? "").trim() }] : [];
  });
}

async function queryAiCascade(prompt: string): Promise<AISongSuggestion[]> {
  if (!useSettings.getState().aiSmartShuffle) return [];
  const result = await queryAiJson("You are an expert music curator. Return only valid JSON with a songs array.", prompt);
  return songSuggestions(result ?? []);
}

/** Free fallback: iTunes API for similar tracks by artist/genre */
async function queryFreeFallback(track: Track, count: number): Promise<AISongSuggestion[]> {
  try {
    const term = encodeURIComponent(track.artist || track.title);
    const url = `https://itunes.apple.com/search?term=${term}&entity=song&limit=${count * 2}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const json = await res.json();
    const results = json.results ?? [];
    const suggestions: AISongSuggestion[] = [];
    const seen = new Set<string>();

    for (const r of results) {
      const title = r.trackName?.trim();
      const artist = r.artistName?.trim();
      if (!title || !artist) continue;
      if (title.toLowerCase() === track.title.toLowerCase()) continue;
      const key = `${title.toLowerCase()}::${artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      suggestions.push({ title, artist });
      if (suggestions.length >= count) break;
    }
    return suggestions;
  } catch {
    return [];
  }
}

/** Resolves an array of { title, artist } to playable Track objects via bridge */
export async function resolveSuggestionsToTracks(
  suggestions: AISongSuggestion[],
  excludeIds: Set<string>
): Promise<Track[]> {
  const bridge = requireBridge();
  const resolved: Track[] = [];

  const searches = suggestions.map(async (s) => {
    try {
      const query = `${s.title} ${s.artist}`;
      const searchRes = await bridge.search(query, true);
      const song = searchRes?.songs?.[0];
      if (song && !excludeIds.has(song.id)) {
        return song;
      }
    } catch {
      /* ignore individual search failures */
    }
    return null;
  });

  const results = await Promise.all(searches);
  for (const song of results) {
    if (song && !resolved.some((t) => t.id === song.id)) {
      resolved.push(song);
    }
  }

  return resolved;
}

/**
 * Get intelligent recommendations for a single track:
 * Multi-tier: configured AI provider/model cascade → Free iTunes API → Native YouTube Music Radio
 */
export async function getSmartRecommendations(track: Track, count = 5): Promise<Track[]> {
  const prompt = `Recommend ${count + 2} songs that match the style, genre, vibe, and energy of "${track.title}" by "${track.artist}".
Respond with JSON: {"songs": [{"title": "Song Title", "artist": "Artist Name"}]}`;

  const excludeIds = new Set<string>([track.id]);
  let suggestions = await queryAiCascade(prompt);

  // Tier 2: Free API Fallback
  if (!suggestions.length) {
    suggestions = await queryFreeFallback(track, count);
  }

  // Resolve suggestions to real tracks
  if (suggestions.length) {
    const tracks = await resolveSuggestionsToTracks(suggestions, excludeIds);
    if (tracks.length >= 2) return tracks.slice(0, count);
  }

  // Tier 3: Native YouTube Music Radio fallback
  try {
    const radio = await requireBridge().getRadio(track.id);
    if (radio?.tracks?.length) {
      return radio.tracks.filter((t) => t.id !== track.id).slice(0, count);
    }
  } catch (err) {
    console.warn("[GAAN][AI] Radio fallback failed:", err);
  }

  return [];
}

/**
 * Get intelligent AI recommendations for a playlist:
 * Uses the playlist's tracks and name to suggest songs matching the vibe.
 */
export async function getPlaylistRecommendations(
  playlist: { id: string; name: string; tracks: Track[] },
  count = 5,
  excludeIds?: Set<string>
): Promise<Track[]> {
  const excluded = new Set<string>([
    ...playlist.tracks.map((t) => t.id),
    ...(excludeIds ? Array.from(excludeIds) : []),
  ]);

  const sample =
    playlist.tracks.length > 0
      ? [...playlist.tracks].sort(() => Math.random() - 0.5).slice(0, 5)
      : [];

  const sampleStr = sample.map((t) => `"${t.title}" by ${t.artist}`).join(", ");
  const prompt =
    sample.length > 0
      ? `These selected tracks are part of a playlist: ${sampleStr}.
Recommend ${count + 3} fresh complementary songs that match their style and genre.
Do not recommend any of the sample songs.
Respond strictly with JSON: {"songs": [{"title": "Song Title", "artist": "Artist Name"}]}`
      : `Recommend ${count + 3} popular great songs.
Respond strictly with JSON: {"songs": [{"title": "Song Title", "artist": "Artist Name"}]}`;

  let suggestions = await queryAiCascade(prompt);

  // Tier 2: Free Fallback
  if (!suggestions.length && sample.length > 0) {
    const pick = sample[Math.floor(Math.random() * sample.length)];
    suggestions = await queryFreeFallback(pick, count + 2);
  }

  // Resolve to tracks
  if (suggestions.length) {
    const tracks = await resolveSuggestionsToTracks(suggestions, excluded);
    if (tracks.length >= count) return tracks.slice(0, count);
    if (tracks.length > 0) return tracks;
  }

  // Tier 3: Radio or search fallback
  try {
    const bridge = requireBridge();
    if (sample.length > 0) {
      const radio = await bridge.getRadio(sample[0].id);
      if (radio?.tracks?.length) {
        return radio.tracks.filter((t) => !excluded.has(t.id)).slice(0, count);
      }
    } else {
      const searchRes = await bridge.search(playlist.name, true);
      if (searchRes?.songs?.length) {
        return (searchRes.songs as Track[]).filter((t: Track) => !excluded.has(t.id)).slice(0, count);
      }
    }
  } catch (err) {
    console.warn("[GAAN][AI] Playlist fallback failed:", err);
  }

  return [];
}

/**
 * Variety Shuffle: distributes tracks so the same artist is rarely consecutive,
 * creating an organic, dynamic vibe transition.
 */
function artistVarietyShuffle(tracks: Track[]): Track[] {
  if (tracks.length <= 2) return [...tracks].reverse();

  const groups: Record<string, Track[]> = {};
  for (const t of tracks) {
    const artist = (t.artist || "unknown").toLowerCase();
    if (!groups[artist]) groups[artist] = [];
    groups[artist].push(t);
  }

  for (const key of Object.keys(groups)) {
    groups[key].sort(() => Math.random() - 0.5);
  }

  const sortedKeys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
  const result: Track[] = [];
  let remaining = true;

  while (remaining) {
    remaining = false;
    for (const key of sortedKeys) {
      if (groups[key].length > 0) {
        result.push(groups[key].shift()!);
        remaining = true;
      }
    }
  }

  return result;
}

/**
 * Smart Queue Shuffle:
 * Reorders upcoming songs intelligently using AI harmonic flow or artist variety.
 */
export async function applySmartShuffle(): Promise<{ success: boolean; count: number; mode: string }> {
  const player = usePlayer.getState();
  const current = player.queue[player.index];
  const upcoming = player.queue.slice(player.index + 1);

  if (upcoming.length <= 1) {
    useUI.getState().toast("Queue has fewer than 2 upcoming songs to shuffle", "info");
    return { success: false, count: 0, mode: "none" };
  }

  const settings = useSettings.getState();
  let reordered: Track[] | null = null;
  let mode = "variety";

  if (settings.aiSmartShuffle && current && upcoming.length <= 25) {
    try {
      const titles = upcoming.map((t, idx) => `${idx + 1}. "${t.title}" by ${t.artist}`).join("\n");
      const prompt = `Current track playing: "${current.title}" by ${current.artist}.
Below are ${upcoming.length} upcoming songs in the queue:
${titles}

Order these songs for a smooth listening flow (tempo, mood, and vibe transitions, with varied artists).
Respond with JSON: {"order":[3,1,4,2]} using every 1-based index exactly once.`;
      const result = await queryAiJson<{ order?: unknown; indices?: unknown } | number[]>(
        "You order songs for listening flow. Return only a JSON object containing an order array of 1-based indices.",
        prompt,
        { timeoutMs: 6500 }
      );
      const indices = Array.isArray(result) ? result : result?.order ?? result?.indices;
      if (Array.isArray(indices) && indices.length === upcoming.length &&
          indices.every((value) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= upcoming.length) &&
          new Set(indices).size === upcoming.length) {
        reordered = indices.map((index) => upcoming[Number(index) - 1]);
        mode = "ai";
      }
    } catch (err) {
      console.warn("[GAAN][AI] AI Smart Shuffle order failed, falling back to Variety Shuffle:", err);
    }
  }

  // Fallback to organic Artist Variety Shuffle
  if (!reordered || reordered.length !== upcoming.length) {
    reordered = artistVarietyShuffle(upcoming);
  }

  // Apply to queue
  const newQueue = [...player.queue.slice(0, player.index + 1), ...reordered];
  usePlayer.setState({ queue: newQueue, shuffle: true });

  const msg = mode === "ai" ? "Queue Smart-Shuffled with AI flow" : "Queue shuffled with artist variety";
  useUI.getState().toast(msg, "success");

  return { success: true, count: reordered.length, mode };
}

/**
 * Add AI Recommendations to upcoming queue
 */
export async function addAISuggestionsToQueue(count = 5): Promise<void> {
  const current = usePlayer.getState().queue[usePlayer.getState().index];
  if (!current) {
    useUI.getState().toast("Play a song first to get AI recommendations", "info");
    return;
  }

  useUI.getState().toast("Generating smart recommendations…", "info", 2000);

  try {
    const recs = await getSmartRecommendations(current, count);
    if (!recs.length) {
      useUI.getState().toast("Could not find matching recommendations right now", "warning");
      return;
    }

    usePlayer.getState().addToQueue(recs);
    useUI.getState().toast(`Added ${recs.length} smart recommendations to queue`, "success");
  } catch (err) {
    console.error("[GAAN][AI] addAISuggestionsToQueue error:", err);
    useUI.getState().toast("Failed to generate recommendations", "error");
  }
}
