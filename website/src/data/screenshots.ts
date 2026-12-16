import rebuildScreenshotFiles from "virtual:rebuild-screenshots";

export type DeviceType = "desktop" | "mobile";
export type ShowcaseEdition = "desktop" | "mobile" | "kotlin";

export type ScreenshotCategory =
  | "home" | "player" | "lyrics" | "library"
  | "insights" | "rooms" | "settings" | "themes";

/**
 * "window"  -> full app screenshot, shown inside a desktop / phone frame.
 * "widget"  -> already-cropped capture (e.g. mini player). Never stretched or
 *              cropped again: it is centred, uncropped, on a soft stage.
 */
export type ScreenshotFit = "window" | "widget";

export interface ScreenshotItem {
  id: string;
  device: DeviceType;
  edition: ShowcaseEdition;
  title: string;
  category: ScreenshotCategory;
  description: string;
  highlights: string[];
  src: string;
  fit?: ScreenshotFit; // default "window"
  badge?: string;
}

/** Labels for the tab row. Icons are mapped in ScreenshotGallery. */
export const CATEGORY_LABELS: Record<ScreenshotCategory, string> = {
  home: "Home",
  player: "Player",
  lyrics: "Lyrics",
  library: "Library",
  insights: "Insights",
  rooms: "Rooms",
  settings: "Settings",
  themes: "Themes",
};

/* Slide order = tab order. Tabs are built from the categories present, in first-seen order. */
export const DESKTOP_SCREENSHOTS: ScreenshotItem[] = [
  {
    id: "dt-home",
    device: "desktop",
    edition: "desktop",
    title: "Home & quick discovery",
    category: "home",
    badge: "Main window",
    description:
      "Pick up where you left off. Recent tracks, playlists made for you and mixes built from your listening sit on one calm dashboard.",
    highlights: ["Jump back in grid", "Smart playlists & mixes", "Quick actions"],
    src: "/screenshots-desktop/home.png",
  },
  {
    id: "dt-local",
    device: "desktop",
    edition: "desktop",
    title: "Local music library",
    category: "library",
    badge: "Local first",
    description:
      "Point Gaan at a folder and it scans, reads tags and builds your library, with instant search across songs, albums and artists.",
    highlights: ["Folder scanning", "Tag recognition & editing", "Instant search"],
    src: "/screenshots-desktop/local-music.png",
  },
  {
    id: "dt-replay",
    device: "desktop",
    edition: "desktop",
    title: "Gaan Replay & listening stats",
    category: "insights",
    badge: "Replay",
    description:
      "See what you actually listen to. Top artists, top tracks, total playtime and month-by-month history, all computed on your device.",
    highlights: ["Top artists & tracks", "Playtime totals", "Monthly history"],
    src: "/screenshots-desktop/replay.png",
  },
  {
    id: "dt-lyrics",
    device: "desktop",
    edition: "desktop",
    title: "Synced karaoke lyrics",
    category: "lyrics",
    badge: "Synced lyrics",
    description:
      "Lyrics follow the song line by line, scroll on their own, and can be nudged earlier or later when a track is slightly off.",
    highlights: ["Line-by-line highlight", "Auto-scroll", "Manual offset adjust"],
    src: "/screenshots-desktop/lyrics.png",
  },
  {
    id: "dt-queue",
    device: "desktop",
    edition: "desktop",
    title: "Playback queue & up next",
    category: "player",
    badge: "Queue manager",
    description:
      "Reorder the queue by dragging, clear it in one click, look back through history and let recommendations fill the gaps.",
    highlights: ["Drag-and-drop reorder", "Clear all & history", "Auto-recommendations"],
    src: "/screenshots-desktop/queue.png",
  },
  {
    id: "dt-miniplayer",
    device: "desktop",
    edition: "desktop",
    title: "Always-on-top mini player",
    category: "player",
    fit: "widget",
    badge: "Floating widget",
    description:
      "A compact floating player that stays above your other windows, with album art, scrubber, play/pause and a queue toggle.",
    highlights: ["Stays on top", "Scrubber & controls", "Queue toggle"],
    src: "/screenshots-desktop/miniplayer.png",
  },
  {
    id: "dt-fullscreen",
    device: "desktop",
    edition: "desktop",
    title: "Immersive fullscreen player",
    category: "player",
    badge: "Fullscreen",
    description:
      "A distraction-free fullscreen mode where the artwork leads and a slowly moving ambient background follows the music.",
    highlights: ["Ambient animated backdrop", "Artwork-first layout", "No chrome"],
    src: "/screenshots-desktop/fullscreen.png",
  },
  {
    id: "dt-settings",
    device: "desktop",
    edition: "desktop",
    title: "Audio & equalizer preferences",
    category: "settings",
    badge: "Audio",
    description:
      "Choose your output device, set crossfade length, turn on normalization and shape the sound with the equalizer.",
    highlights: ["Output device picker", "Crossfade duration", "Normalization & EQ"],
    src: "/screenshots-desktop/settings.jpg",
  },
  {
    id: "dt-theme-olive",
    device: "desktop",
    edition: "desktop",
    title: "Custom accent themes",
    category: "themes",
    badge: "Themes",
    description:
      "Make the app yours with multiple colour palettes, or let it follow your system accent colour.",
    highlights: ["Multiple palettes", "System accent sync", "Applies app-wide"],
    src: "/screenshots-desktop/theme-olive.png",
  },
];

export const KOTLIN_SCREENSHOTS: ScreenshotItem[] = [
  {
    id: "kt-home",
    device: "mobile",
    edition: "kotlin",
    title: "Kotlin Android home & picks",
    category: "home",
    badge: "Kotlin Android",
    description:
      "A clean Material You home screen with fast access to downloads, favourites and listening history.",
    highlights: ["Downloads & favourites", "History shortcuts", "One-thumb layout"],
    src: "/screenshots-mobile/home.jpeg",
  },
  {
    id: "kt-player",
    device: "mobile",
    edition: "kotlin",
    title: "Android now playing",
    category: "player",
    badge: "Now playing",
    description:
      "A gesture-friendly player with a lyrics toggle, audio output selector and a queue sheet that slides up from the bottom.",
    highlights: ["Lyrics toggle", "Output selector", "Queue sheet"],
    src: "/screenshots-mobile/player.jpeg",
  },
  {
    id: "kt-lyrics",
    device: "mobile",
    edition: "kotlin",
    title: "Full-screen mobile lyrics",
    category: "lyrics",
    badge: "OLED ready",
    description:
      "Large, high-contrast lyrics made for easy reading on handheld OLED screens.",
    highlights: ["Large readable type", "High contrast", "Synced scrolling"],
    src: "/screenshots-mobile/lyrics.jpeg",
  },
  {
    id: "kt-downloads",
    device: "mobile",
    edition: "kotlin",
    title: "Offline downloads manager",
    category: "library",
    badge: "Offline",
    description:
      "Manage downloaded albums, check storage use and choose to auto-download only over Wi-Fi.",
    highlights: ["Storage usage", "Wi-Fi-only downloads", "Per-album control"],
    src: "/screenshots-mobile/downloads.jpeg",
  },
  {
    id: "kt-listen-together",
    device: "mobile",
    edition: "kotlin",
    title: "Listen together (synced rooms)",
    category: "rooms",
    badge: "Multiplayer",
    description:
      "Create a room or scan a QR code to hear the same track at the same moment as your friends.",
    highlights: ["Create or join a room", "QR code joining", "Exact sync"],
    src: "/screenshots-mobile/listen together.jpeg",
  },
  {
    id: "kt-ambient",
    device: "mobile",
    edition: "kotlin",
    title: "Ambient gradient visuals",
    category: "themes",
    badge: "Ambient",
    description:
      "The backdrop picks up colours from the album art, giving dark rooms a soft, matching glow.",
    highlights: ["Adapts to album art", "Dark-friendly", "Always on"],
    src: "/screenshots-mobile/ambient mode.jpeg",
  },
  {
    id: "kt-spotify-backup",
    device: "mobile",
    edition: "kotlin",
    title: "Backup & Spotify connect",
    category: "settings",
    badge: "Backup",
    description:
      "Export your library as a JSON backup and link public Spotify playlists with one tap.",
    highlights: ["JSON library export", "Spotify public playlists", "One-tap link"],
    src: "/screenshots-mobile/spotify connect and music backup.jpeg",
  },
];

/** Backwards-compatible alias */
export const MOBILE_SCREENSHOTS = KOTLIN_SCREENSHOTS;

export interface ExpectedRebuildScreenshotSpec {
  key: string;
  recommendedFilename: string;
  title: string;
  category: ScreenshotCategory;
  badge: string;
  description: string;
  highlights: string[];
  aliases: string[];
  device?: DeviceType;
}

/* Ordered in showcase tab order: Home -> Player -> Lyrics -> Library -> Insights -> Settings -> Themes */
export const EXPECTED_REBUILD_SCREENSHOTS: ExpectedRebuildScreenshotSpec[] = [
  // 1. Home & Discovery
  {
    key: "home",
    recommendedFilename: "rebuild-home.jpeg",
    title: "Home & Gemini AI Picks",
    category: "home",
    badge: "Home Feed",
    description:
      "Personalized greeting dashboard with Gemini-curated Recommended Picks, listening streak counter, Quick Picks grid, and the floating glass MiniPlayer.",
    highlights: ["Gemini-curated AI picks", "Daily listening streak", "Floating MiniPlayer"],
    aliases: ["rebuild-home", "home"],
  },
  {
    key: "explore",
    recommendedFilename: "rebuild-explore.jpeg",
    title: "Explore, Podcasts & Moods",
    category: "home",
    badge: "Explore",
    description:
      "Browse regional Podcasts alongside 11 colourful Moods & moments cards including Chill, Commute, Energize, Focus, Gaming, Party, and Romance.",
    highlights: ["Podcasts by region", "11 Mood & moment cards", "Floating MiniPlayer"],
    aliases: ["rebuild-explore", "explore"],
  },
  {
    key: "search",
    recommendedFilename: "rebuid-search.jpeg",
    title: "Instant Search & Suggestions",
    category: "home",
    badge: "Search",
    description:
      "Live autocomplete suggestions paired with instant track results showing artist names, album metadata, and play counts.",
    highlights: ["Live search suggestions", "Play counts & metadata", "Quick tap playback"],
    aliases: ["rebuid-search", "rebuild-search", "search"],
  },

  // 2. Player & Queue
  {
    key: "nowplaying",
    recommendedFilename: "rebuild-nowplaying.jpeg",
    title: "Now Playing & Live Visualizer",
    category: "player",
    badge: "Now Playing",
    description:
      "Full-screen adaptive Now Playing view with large cover art, real-time audio spectrum bars, shuffle/repeat controls, and quick sheets.",
    highlights: ["Live audio spectrum", "Adaptive artwork tint", "Quick queue & output"],
    aliases: ["rebuild-nowplaying", "player", "now-playing", "nowplaying"],
  },
  {
    key: "queue",
    recommendedFilename: "rebuild-nowplaying-song queue.jpeg",
    title: "Queue, Smart Shuffle & +AI Recs",
    category: "player",
    badge: "Queue Sheet",
    description:
      "Interactive slide-up queue sheet with Smart Shuffle, +AI Recs track additions, AutoPlay similar songs toggle, track reordering, and Recently played history.",
    highlights: ["Smart Shuffle & +AI Recs", "Track reorder & remove", "Recently played tab"],
    aliases: ["rebuild-nowplaying-song-queue", "queue"],
  },
  {
    key: "output-device",
    recommendedFilename: "rebuild-nowplaying-output device.jpeg",
    title: "Audio Output Route Picker",
    category: "player",
    badge: "Device Output",
    description:
      "Switch audio playback instantaneously between System default speakers and connected Bluetooth or external audio devices from the player sheet.",
    highlights: ["Instant route switching", "Bluetooth & wired output", "Active route indicator"],
    aliases: ["rebuild-nowplaying-output-device", "output-device", "audio-output"],
  },

  // 3. Lyrics
  {
    key: "lyrics",
    recommendedFilename: "rebuild-nowplaying-lyrics.jpeg",
    title: "Synced Multilingual Lyrics & Timing",
    category: "lyrics",
    badge: "Synced Lyrics",
    description:
      "Line-by-line auto-scrolling synchronized lyrics with native multi-script support and a floating Lyrics timing +/- offset adjustment bar.",
    highlights: ["Line-by-line sync", "Floating +/- timing adjust", "Full multilingual / RTL"],
    aliases: ["rebuild-nowplaying-lyrics", "lyrics"],
  },

  // 4. Library & Connected Services
  {
    key: "your-library",
    recommendedFilename: "rebuild-your-library.jpeg",
    title: "Unified Your Library",
    category: "library",
    badge: "Library",
    description:
      "Unified library hub bringing together Liked Songs, Downloads, Local Music, Replay insights, Connected Spotify, Custom Playlists, Folders, and Artists.",
    highlights: ["Playlists, Folders & Artists", "Grid & list toggles", "Connected Spotify shortcut"],
    aliases: ["rebuild-your-library", "your-library", "library"],
  },
  {
    key: "liked-songs",
    recommendedFilename: "rebuild-liked-paylist.jpeg",
    title: "Liked Songs Collection",
    category: "library",
    badge: "Liked Songs",
    description:
      "Artwork collage hero header showing track count, total listening duration, inline Find in playlist filter, sort selector, and one-tap Play or Shuffle.",
    highlights: ["Artwork collage header", "Find in playlist filter", "Recently added sorting"],
    aliases: ["rebuild-liked-paylist", "rebuild-liked-playlist", "liked-songs"],
  },
  {
    key: "liked-miniplayer",
    recommendedFilename: "WhatsApp Image 2026-12-16 at 1.58.50 AM.jpeg",
    title: "Liked Songs · Floating Glass MiniPlayer",
    category: "library",
    badge: "Glass MiniPlayer",
    description:
      "Active track row indicator synced directly with the translucent floating MiniPlayer scrub bar hovering cleanly over navigation tabs.",
    highlights: ["Active playing indicator", "Interactive progress scrub", "Translucent floating bar"],
    aliases: ["whatsapp-image-2026-12-16-at-1-58-50-am", "miniplayer", "widgets"],
  },
  {
    key: "downloads",
    recommendedFilename: "rebuild-library-downloads.jpeg",
    title: "Offline Downloads Manager",
    category: "library",
    badge: "Offline Queue",
    description:
      "Real-time radial progress rings showing track download percentages, active queue status, and offline-ready controls.",
    highlights: ["Live progress rings", "Active download queue", "Cancel & reorder items"],
    aliases: ["rebuild-library-downloads", "downloads"],
  },
  {
    key: "spotify",
    recommendedFilename: "rebuild-spotify-playlists.jpeg",
    title: "Connected Spotify Playlists",
    category: "library",
    badge: "Spotify Match",
    description:
      "Connect your Spotify account to match your Spotify Liked Songs and playlists directly against playable YouTube Music tracks with instant refresh.",
    highlights: ["50+ matched playlists", "Liked Songs sync", "One-tap Refresh / Disconnect"],
    aliases: ["rebuild-spotify-playlists", "spotify"],
  },

  // 5. Insights
  {
    key: "replay",
    recommendedFilename: "rebuild-replay.jpeg",
    title: "Gaan Replay & Story Cards",
    category: "insights",
    badge: "Replay Stats",
    description:
      "Track minutes listened across This week, This month, Last month, This year, and All time — with top artist, peak listening hour, and Story Card sharing.",
    highlights: ["Week to All time periods", "Play Replay & Story Card", "Top artist & peak hour"],
    aliases: ["rebuild-replay", "replay", "stats"],
  },

  // 6. Settings & Controls
  {
    key: "settings-playback",
    recommendedFilename: "rebuild-setting-playback.jpeg",
    title: "Playback Transitions & Speed",
    category: "settings",
    badge: "Playback",
    description:
      "Configure Auto Crossfade, BPM-aware Automix transitions, Skip silence, Autoplay, No-repeat suggestions, and pitch-preserving Playback speed.",
    highlights: ["Auto Crossfade & Automix", "Skip silence detection", "Pitch-preserving tempo"],
    aliases: ["rebuild-setting-playback", "playback"],
  },
  {
    key: "settings-sound",
    recommendedFilename: "rebuild-setting-sound.jpeg",
    title: "Lossless Audio & 10-Band EQ",
    category: "settings",
    badge: "Sound DSP",
    description:
      "Select Lossless streaming quality, adjust loudness Volume leveling, switch audio output devices, and tune the native 10-Band Equalizer.",
    highlights: ["Lossless streaming quality", "Volume leveling", "Native 10-Band Equalizer"],
    aliases: ["rebuild-setting-sound", "equalizer", "sound"],
  },
  {
    key: "settings-ai",
    recommendedFilename: "rebuild-setting-ai-suggestions.jpeg",
    title: "AI Home & Queue Suggestions",
    category: "settings",
    badge: "AI Controls",
    description:
      "Control AI Home Recommendations and AI Enhanced Queue & Shuffle independently, with graceful local recommendation fallbacks when toggled off.",
    highlights: ["AI Home curation", "AI Enhanced Queue & Shuffle", "Local recommendation fallback"],
    aliases: ["rebuild-setting-ai-suggestions", "ai-suggestions"],
  },
  {
    key: "settings-library",
    recommendedFilename: "rebuild-setting-library.jpeg",
    title: "Local Folders & Download Quality",
    category: "settings",
    badge: "Local Library",
    description:
      "Import local audio folders, re-read tags and cover art, automatically filter non-music voice clips, and select Lossless download quality.",
    highlights: ["Local folder import & scan", "Filter non-music clips", "Lossless offline quality"],
    aliases: ["rebuild-setting-library", "local-library"],
  },
  {
    key: "settings-account",
    recommendedFilename: "rebuild-setting-account.jpeg",
    title: "Account, Avatar & Cloud Sync",
    category: "settings",
    badge: "Account Sync",
    description:
      "Cloud-synced @username profile with custom square-cropped profile pictures (synced across Home & Rooms) and one-tap backup controls.",
    highlights: ["Custom 512×512 photo", "Cloud synced badge", "Backup & restore"],
    aliases: ["rebuild-setting-account", "account"],
  },
  {
    key: "settings-data",
    recommendedFilename: "rebuild-setting-yourdata.jpeg",
    title: "Backups & Data Portability",
    category: "settings",
    badge: "Your Data",
    description:
      "Jump to Replay stats, export your full library and listening history into portable backups, restore anytime, or clear device data cleanly.",
    highlights: ["Export & import data", "Replay shortcut", "Reset device data"],
    aliases: ["rebuild-setting-yourdata", "yourdata"],
  },
  {
    key: "settings-about",
    recommendedFilename: "rebuild-setting-appearance-about.jpeg",
    title: "About Gaan & In-App Updater",
    category: "settings",
    badge: "v1.32",
    description:
      "Built-in GitHub release checker showing current app version (1.32), GPL-3.0 open-source license info, and direct website links.",
    highlights: ["Version 1.32 updater", "GPL-3.0 Open Source", "Direct GitHub check"],
    aliases: ["rebuild-setting-appearance-about", "about"],
  },

  // 7. Themes & Appearance
  {
    key: "theme-system",
    recommendedFilename: "rebuild-setting-appearance-system.jpeg",
    title: "Appearance · System & Liquid Glass",
    category: "themes",
    badge: "System Theme",
    description:
      "Match system light/dark mode alongside Dynamic cover theme intensity, Reduce animation, blur controls, and refractive Liquid Glass chrome.",
    highlights: ["System theme sync", "Dynamic cover tint", "Liquid Glass toggle"],
    aliases: ["rebuild-setting-appearance-system", "appearance-system", "system"],
  },
  {
    key: "theme-light",
    recommendedFilename: "rebuild-setting-appearance-light.jpeg",
    title: "Theme · Bright Light Mode",
    category: "themes",
    badge: "Light Theme",
    description:
      "Crisp daytime monochrome surface pairing clean white cards with high-contrast controls and a translucent glass bottom MiniPlayer.",
    highlights: ["Bright monochrome UI", "Crisp typography", "Glass MiniPlayer bar"],
    aliases: ["rebuild-setting-appearance-light", "light"],
  },
  {
    key: "theme-dark",
    recommendedFilename: "rebuild-setting-appearance-dark.jpeg",
    title: "Theme · Deep Dark Mode",
    category: "themes",
    badge: "Dark Theme",
    description:
      "Deep OLED-ready dark palette with high-contrast switches, refractive chrome controls, and subtle album cover wash.",
    highlights: ["True dark OLED surface", "Subtle album wash", "Night-friendly contrast"],
    aliases: ["rebuild-setting-appearance-dark", "dark"],
  },
  {
    key: "theme-olive",
    recommendedFilename: "rebuild-setting-appearance-olive.jpeg",
    title: "Theme · Olive & Cream Palette",
    category: "themes",
    badge: "Olive & Cream",
    description:
      "Warm forest olive and cream designer palette transforming backgrounds, switches, and navigation pills cleanly across the app.",
    highlights: ["Olive green & cream", "Custom designer tokens", "Full UI consistency"],
    aliases: ["rebuild-setting-appearance-olive", "olive"],
  },
  {
    key: "theme-rose",
    recommendedFilename: "rebuild-setting-appearance-Rose.jpeg",
    title: "Theme · Rose Velvet Palette",
    category: "themes",
    badge: "Rose Velvet",
    description:
      "Rich burgundy and dusty rose velvet designer palette with soft rose accents across pills, switches, and active chrome.",
    highlights: ["Rose velvet & burgundy", "Custom tinted chrome", "Instant theme switch"],
    aliases: ["rebuild-setting-appearance-rose", "rose"],
  },
];

function normalizeStem(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function formatFallbackTitle(filename: string): string {
  const clean = filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  return clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Matches files placed inside `website/public/screenshots-rebuild/` with curated metadata.
 * Exact alias matches take precedence over prefix matches so `rebuild-nowplaying`
 * never swallows `rebuild-nowplaying-lyrics`. Any extra files are appended automatically.
 */
export function buildRebuildScreenshots(files: string[]): ScreenshotItem[] {
  if (!files || files.length === 0) return [];

  const fileEntries = files.map((file) => ({
    file,
    stem: normalizeStem(file),
  }));

  const usedFiles = new Set<string>();
  const matchedByIndex = new Map<number, ScreenshotItem>();

  const toItem = (spec: ExpectedRebuildScreenshotSpec, file: string): ScreenshotItem => ({
    id: `mob-${spec.key}`,
    device: spec.device ?? "mobile",
    edition: "mobile",
    title: spec.title,
    category: spec.category,
    badge: spec.badge,
    description: spec.description,
    highlights: spec.highlights,
    src: `/screenshots-rebuild/${encodeURIComponent(file)}`,
  });

  // Pass 1: exact normalized stem matches
  EXPECTED_REBUILD_SCREENSHOTS.forEach((spec, idx) => {
    const candidates = spec.aliases.map((a) => a.toLowerCase());
    const exactHit = fileEntries.find(
      (entry) => !usedFiles.has(entry.file) && candidates.includes(entry.stem)
    );
    if (exactHit) {
      usedFiles.add(exactHit.file);
      matchedByIndex.set(idx, toItem(spec, exactHit.file));
    }
  });

  // Pass 2: prefix fallback for any specs/files not matched exactly
  EXPECTED_REBUILD_SCREENSHOTS.forEach((spec, idx) => {
    if (matchedByIndex.has(idx)) return;
    const candidates = spec.aliases.map((a) => a.toLowerCase());
    const prefixHit = fileEntries.find(
      (entry) =>
        !usedFiles.has(entry.file) &&
        candidates.some((alias) => entry.stem.startsWith(`${alias}-`))
    );
    if (prefixHit) {
      usedFiles.add(prefixHit.file);
      matchedByIndex.set(idx, toItem(spec, prefixHit.file));
    }
  });

  const ordered: ScreenshotItem[] = [];
  EXPECTED_REBUILD_SCREENSHOTS.forEach((_, idx) => {
    const item = matchedByIndex.get(idx);
    if (item) ordered.push(item);
  });

  // Pass 3: include any extra images added by the user
  for (const entry of fileEntries) {
    if (usedFiles.has(entry.file)) continue;
    ordered.push({
      id: `mob-extra-${entry.stem}`,
      device: "mobile",
      edition: "mobile",
      title: formatFallbackTitle(entry.file),
      category: "player",
      badge: "Android & iOS",
      description: "Captured directly from Gaan Mobile (React Native + Expo).",
      highlights: ["React Native + Expo", "Android & iOS"],
      src: `/screenshots-rebuild/${encodeURIComponent(entry.file)}`,
    });
  }

  return ordered;
}

export const CROSSPLATFORM_SCREENSHOTS: ScreenshotItem[] = buildRebuildScreenshots(rebuildScreenshotFiles);
export const REBUILD_SCREENSHOTS = CROSSPLATFORM_SCREENSHOTS;
