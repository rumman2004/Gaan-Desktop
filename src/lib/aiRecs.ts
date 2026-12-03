/**
 * AI Music Recommendations & Smart Queue Shuffle
 *
 * Multi-tier recommendation architecture:
 *  - Tier 1 (AI): Gemini, NVIDIA NIM, OpenRouter Free, Groq, Cohere or OpenAI-compatible endpoints
 *  - Tier 2 (Free API Fallback): iTunes free music recommendation endpoints
 *  - Tier 3 (Engine Fallback): Native YouTube Music Radio (getRadio)
 *
 * All suggestions resolve to playable Track objects via the native bridge.
 * If any tier fails or times out, the engine falls back gracefully without
 * crashing or interrupting playback.
 */

import {
  useSettings,
  ENV_GEMINI_KEY,
  ENV_NVIDIA_KEY,
  ENV_NVIDIA_MODEL,
  ENV_OPENROUTER_KEY,
  ENV_OPENROUTER_MODEL,
  ENV_GROQ_KEY,
  ENV_COHERE_KEY,
  ENV_OPENAI_KEY,
  ENV_OPENAI_BASE,
  ENV_OPENAI_MODEL,
} from "../stores/settings";
import { usePlayer } from "../stores/player";
import { useUI } from "../stores/ui";
import { requireBridge } from "./bridge";
import type { Track } from "../types";

export interface AISongSuggestion {
  title: string;
  artist: string;
  reason?: string;
  mood?: string;
}

export type SupportedAiProvider = "gemini" | "nvidia" | "openrouter" | "groq" | "cohere" | "openai";
export const NVIDIA_FREE_MODELS = [
  "meta/llama-3.3-70b-instruct",
  "qwen/qwen2.5-72b-instruct",
  "nvidia/llama-3.1-nemotron-70b-instruct",
] as const;
export const OPENROUTER_FREE_MODELS = [
  "openrouter/free",
  "google/gemini-2.0-flash-exp:free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "deepseek/deepseek-chat-v3-0324:free",
  "qwen/qwen3-32b:free",
  "mistralai/mistral-small-3.1-24b-instruct:free",
] as const;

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
  const s = useSettings.getState();
  return !!(s.geminiApiKey || ENV_GEMINI_KEY || s.nvidiaApiKey || ENV_NVIDIA_KEY ||
    s.openrouterApiKey || ENV_OPENROUTER_KEY || s.groqApiKey || ENV_GROQ_KEY ||
    s.cohereApiKey || ENV_COHERE_KEY || s.openaiApiKey || ENV_OPENAI_KEY);
}

/** Test an AI key to give instant feedback in Settings */
export async function testAiKey(
  provider: SupportedAiProvider,
  overrideKey?: string,
  extraOptions?: { baseUrl?: string; model?: string }
): Promise<{ ok: boolean; message: string }> {
  const rawKey = overrideKey !== undefined ? overrideKey : providerKey(provider);
  const key = rawKey.trim();
  if (!key) return { ok: false, message: "Please enter an API key." };
  try {
    const model = providerModels(provider, extraOptions?.model)[0];
    await requestAiJson(provider, key, "Return a JSON object.", "Respond with {\"ok\":true}.", model, 5000, extraOptions?.baseUrl);
    return { ok: true, message: `${providerLabel(provider)} verified successfully.` };
  } catch (err) {
    return { ok: false, message: `${providerLabel(provider)} error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function providerKey(provider: SupportedAiProvider, s = useSettings.getState()): string {
  const keys: Record<SupportedAiProvider, string> = {
    gemini: s.geminiApiKey || ENV_GEMINI_KEY,
    nvidia: s.nvidiaApiKey || ENV_NVIDIA_KEY,
    openrouter: s.openrouterApiKey || ENV_OPENROUTER_KEY,
    groq: s.groqApiKey || ENV_GROQ_KEY,
    cohere: s.cohereApiKey || ENV_COHERE_KEY,
    openai: s.openaiApiKey || ENV_OPENAI_KEY,
  };
  return keys[provider].trim();
}

function providerLabel(provider: SupportedAiProvider): string {
  return ({ gemini: "Google Gemini", nvidia: "NVIDIA NIM", openrouter: "OpenRouter", groq: "Groq",
    cohere: "Cohere", openai: "OpenAI / Custom" })[provider];
}

function providerModels(provider: SupportedAiProvider, requested?: string): string[] {
  if (provider === "nvidia") return [...new Set([requested || useSettings.getState().nvidiaModel || ENV_NVIDIA_MODEL, ...NVIDIA_FREE_MODELS])];
  if (provider === "openrouter") return [...new Set([requested || useSettings.getState().openrouterModel || ENV_OPENROUTER_MODEL, ...OPENROUTER_FREE_MODELS])];
  return [requested || (provider === "groq" ? "openai/gpt-oss-120b" : provider === "cohere" ? "command-r7b-12-2024" :
    provider === "gemini" ? "gemini-2.5-flash" : useSettings.getState().openaiModel || ENV_OPENAI_MODEL)];
}

async function requestAiJson(
  provider: SupportedAiProvider,
  key: string,
  systemPrompt: string,
  userPrompt: string,
  model: string | undefined,
  timeoutMs: number,
  openAiBaseOverride?: string
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url: string;
  let headers: Record<string, string> = { "Content-Type": "application/json" };
  let body: Record<string, unknown>;

  if (provider === "gemini") {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
    body = { contents: [{ role: "user", parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
      generationConfig: { temperature: 0.7, responseMimeType: "application/json" } };
  } else if (provider === "cohere") {
    url = "https://api.cohere.com/v2/chat";
    headers.Authorization = `Bearer ${key}`;
    body = { model, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
      max_tokens: 1200 };
  } else {
    const settings = useSettings.getState();
    const base = provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" :
      provider === "openrouter" ? "https://openrouter.ai/api/v1" :
      provider === "groq" ? "https://api.groq.com/openai/v1" :
      (openAiBaseOverride || settings.openaiBaseUrl || ENV_OPENAI_BASE).replace(/\/+$/, "");
    const isXingchi = provider === "openai" && base.includes("xingchiapi.com");
    headers.Authorization = `Bearer ${key}`;
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://gaan.app";
      headers["X-Title"] = "GAAN Music";
    }
    if (isXingchi) {
      headers["x-openai-actor-authorization"] = "local-image-extension";
      headers["User-Agent"] = "Codex CLI";
      url = `${base}/responses`;
      body = { model, input: `${systemPrompt}\n\n${userPrompt}` };
    } else {
      url = `${base}/chat/completions`;
      body = { model, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
        temperature: 0.7, max_tokens: 1400 };
    }
  }

  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }
  const response = await res.json();
  const responseOutput = Array.isArray(response.output)
    ? response.output.find((item: { type?: string; role?: string }) => item.type === "message" || item.role === "assistant")?.content?.[0]?.text
    : typeof response.output === "string" ? response.output : undefined;
  const rawContent = provider === "gemini" ? response.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("\n") :
    provider === "cohere" ? response.message?.content?.map((part: { text?: string }) => part.text ?? "").join("\n") :
      response.choices?.[0]?.message?.content ?? responseOutput ?? response.output_text ?? response.text;
  const content = typeof rawContent === "string" ? rawContent :
    Array.isArray(rawContent) ? rawContent.map((part) => typeof part === "string" ? part : part?.text ?? "").join("\n") : "";
  if (typeof content !== "string" || !content.trim()) throw new Error("Provider returned an empty response.");
  return extractJsonPayload(content);
}

export async function queryAiJson<T = unknown>(
  systemPrompt: string,
  userPrompt: string,
  opts: { provider?: SupportedAiProvider | "auto"; model?: string; timeoutMs?: number } = {}
): Promise<T | null> {
  const settings = useSettings.getState();
  const order: SupportedAiProvider[] = ["gemini", "nvidia", "openrouter", "groq", "cohere", "openai"];
  const preferred = opts.provider ?? settings.aiProvider;
  if (preferred !== "auto") order.splice(order.indexOf(preferred), 1), order.unshift(preferred);
  for (const [index, provider] of order.entries()) {
    const key = providerKey(provider);
    if (!key) continue;
    for (const model of providerModels(provider, index === 0 ? opts.model : undefined)) {
      try {
        return await requestAiJson(provider, key, systemPrompt, userPrompt, model, opts.timeoutMs ?? 9000) as T;
      } catch (error) {
        console.warn(`[GAAN][AI] ${providerLabel(provider)} model ${model} failed, cascading:`, error);
      }
    }
  }
  return null;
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
      ? `The user has a music playlist titled "${playlist.name}" containing tracks like: ${sampleStr}.
Recommend ${count + 3} fresh complementary songs that match this vibe, style, and genre.
Do not recommend any of the sample songs.
Respond strictly with JSON: {"songs": [{"title": "Song Title", "artist": "Artist Name"}]}`
      : `Recommend ${count + 3} popular great songs for a playlist titled "${playlist.name}".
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
