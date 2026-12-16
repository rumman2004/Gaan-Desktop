export type AppEdition = "desktop" | "mobile" | "kotlin";

export interface GaanEditionSpec {
  label: string;
  value: string;
}

export interface GaanEditionInfo {
  id: AppEdition;
  name: string;
  shortName: string;
  divisionLabel: string;
  tagline: string;
  stack: string;
  platformsLabel: string;
  minOS: string;
  repo: string;
  repoUrl: string;
  releasesUrl: string;
  issuesUrl: string;
  badge: string;
  description: string;
  specs: GaanEditionSpec[];
  highlights: string[];
}

export const GAAN_EDITIONS: Record<AppEdition, GaanEditionInfo> = {
  desktop: {
    id: "desktop",
    name: "Gaan Desktop",
    shortName: "Desktop & Mac",
    divisionLabel: "Desktop & Mac",
    tagline: "Desktop Application",
    stack: "Electron + React",
    platformsLabel: "Windows & macOS",
    minOS: "Windows 10+ · macOS 12+",
    repo: "rumman2004/Gaan-Desktop",
    repoUrl: "https://github.com/rumman2004/Gaan-Desktop",
    releasesUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
    issuesUrl: "https://github.com/rumman2004/Gaan-Desktop/issues",
    badge: "Windows & macOS",
    description:
      "Full desktop music experience engineered with Electron and React. Features frameless OS window controls, tray and taskbar playback actions, always-on-top mini player, 10-band EQ, Replay stats, and global keyboard shortcuts.",
    specs: [
      { label: "Framework", value: "Electron + React · TypeScript" },
      { label: "Platforms", value: "Windows 10/11 · macOS 12+" },
      { label: "Audio Pipeline", value: "10-Band EQ · Crossfade · Normalization" },
      { label: "Packages", value: "Windows (.exe) · macOS (.dmg)" },
    ],
    highlights: [
      "Native Windows taskbar & macOS menu bar controls",
      "Always-on-top draggable Floating Mini Player",
      "Local folder scanner, Replay stats & Listen Together Rooms",
      "Media key bindings & customizable hotkeys",
    ],
  },
  mobile: {
    id: "mobile",
    name: "Gaan Mobile",
    shortName: "Android & iOS",
    divisionLabel: "Android & iOS",
    tagline: "Cross-Platform Mobile",
    stack: "React Native + Expo",
    platformsLabel: "Android & iOS",
    minOS: "Android 7.0+ · iOS 16.4+",
    repo: "rumman2004/Gaan-Rebuild",
    repoUrl: "https://github.com/rumman2004/Gaan-Rebuild",
    releasesUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
    issuesUrl: "https://github.com/rumman2004/Gaan-Rebuild/issues",
    badge: "Android & iOS",
    description:
      "Unified cross-platform mobile edition built with React Native + Expo and a custom Kotlin + Swift DSP audio engine. Brings full Gaan playback parity to both Android phones/tablets and iPhone/iPad.",
    specs: [
      { label: "Framework", value: "React Native + Expo SDK 58" },
      { label: "Platforms", value: "Android 7.0+ · iOS / iPadOS 16.4+" },
      { label: "Audio Engine", value: "Native Kotlin & Swift Dual-Deck DSP" },
      { label: "Packages", value: "Universal & ARM64 (.apk) · iOS (.ipa)" },
    ],
    highlights: [
      "Dual-deck crossfade, 10-band EQ & 32-band FFT visuals",
      "Turntable, Record & Compact home screen widgets",
      "Liquid Glass (iOS) & RenderNode blur MiniPlayer",
      "Responsive phone layout & 3-pane tablet workspace",
    ],
  },
  kotlin: {
    id: "kotlin",
    name: "Gaan",
    shortName: "Native Android",
    divisionLabel: "Native Android",
    tagline: "Native Android App",
    stack: "Kotlin",
    platformsLabel: "Android only",
    minOS: "Android 8.0+",
    repo: "rumman2004/Gaan",
    repoUrl: "https://github.com/rumman2004/Gaan",
    releasesUrl: "https://github.com/rumman2004/Gaan/releases/latest",
    issuesUrl: "https://github.com/rumman2004/Gaan/issues",
    badge: "Android Only",
    description:
      "Dedicated native Android client written in Kotlin for listeners who want lightweight, OS-native Material You ergonomics, lossless FLAC audio support, Echo Find song recognition, and Data Saver controls.",
    specs: [
      { label: "Framework", value: "Native Kotlin · Jetpack / Android SDK" },
      { label: "Platforms", value: "Android 8.0 (Oreo) or later" },
      { label: "Audio Engine", value: "Media3 ExoPlayer · 16/24-bit FLAC" },
      { label: "Packages", value: "Universal (.apk) · ARM64 / ARM / x86_64" },
    ],
    highlights: [
      "Native Material You dynamic cover theming",
      "Echo Find ambient music recognition built in",
      "Lossless 16-bit / 24-bit FLAC streaming & Data Saver",
      "Bluetooth auto-resume & Dynamic Island notifications",
    ],
  },
};

export const GAAN_EDITION_ORDER: AppEdition[] = ["desktop", "mobile", "kotlin"];
