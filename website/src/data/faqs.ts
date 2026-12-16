export interface FAQItem {
  id: string;
  question: string;
  answer: string;
  category: FAQCategoryKey;
}

export type FAQCategoryKey =
  | "all"
  | "general"
  | "installation"
  | "account"
  | "playback"
  | "library"
  | "rooms"
  | "troubleshooting";

export const FAQ_CATEGORIES = [
  { key: "all" as FAQCategoryKey, label: "All Questions" },
  { key: "general" as FAQCategoryKey, label: "General & Licensing" },
  { key: "installation" as FAQCategoryKey, label: "Editions & Installation" },
  { key: "playback" as FAQCategoryKey, label: "Playback & Audio" },
  { key: "library" as FAQCategoryKey, label: "Library & Playlists" },
  { key: "account" as FAQCategoryKey, label: "Privacy & Accounts" },
  { key: "rooms" as FAQCategoryKey, label: "Rooms" },
];

export const FAQS: FAQItem[] = [
  {
    id: "what-is-gaan",
    question: "What is Gaan, and how are the three editions divided?",
    answer: "Gaan brings online streaming, your own local collection, playlists and synced lyrics into three purpose-built open-source apps: **Gaan Desktop** (Electron + React for Windows & macOS), **Gaan Mobile** (React Native + Expo cross-platform for Android & iOS), and **Gaan** (native Kotlin Android client).",
    category: "general",
  },
  {
    id: "which-mobile-app",
    question: "What is the difference between Gaan Mobile and Gaan (Native Android)?",
    answer: "**Gaan Mobile** (React Native + Expo) targets both Android and iOS with unified UI parity to Desktop, native Swift/Kotlin dual-deck DSP, Home Screen widgets, and adaptive tablet views. **Gaan** (Native Kotlin) is built specifically for Android with Material You theming, Echo Find song recognition, and Data Saver mode.",
    category: "installation",
  },
  {
    id: "is-gaan-free",
    question: "Is Gaan free to use?",
    answer: "Yes. Every edition of Gaan is 100% free to download and use under the GPL-3.0 open-source license. There are zero ads, subscriptions or locked tiers. Core playback, streaming, local files and lyrics work without an account; an account is only needed for cloud sync and Gaan Rooms.",
    category: "general",
  },
  {
    id: "open-source",
    question: "Are all three editions open source?",
    answer: "Yes. Every repository is public on GitHub under GPL-3.0 so anyone can review the source, build locally or contribute: [Gaan Desktop](https://github.com/rumman2004/Gaan-Desktop) · [Gaan Mobile (Android & iOS)](https://github.com/rumman2004/Gaan-Rebuild) · [Gaan (Native Android)](https://github.com/rumman2004/Gaan)",
    category: "general",
  },
  {
    id: "system-requirements",
    question: "What operating systems and versions are supported?",
    answer: "**Gaan Desktop** supports Windows 10 (1903+) / Windows 11 (x64) and macOS 12+ (Apple Silicon & Intel). **Gaan Mobile** supports Android 7.0+ and iOS / iPadOS 16.4+. **Gaan (Native Kotlin)** supports Android 8.0+.",
    category: "installation",
  },
  {
    id: "mobile-apps",
    question: "How do I install Gaan on Android or iOS?",
    answer: "On Android, pick either **Gaan Mobile** or **Gaan (Native Android)** in the Downloads section and download the recommended Universal `.apk` package. On iOS 16.4+, download the unsigned `.ipa` under **Gaan Mobile** and sideload it using **AltStore**, **SideStore**, **Sideloadly**, or **TrollStore**.",
    category: "installation",
  },
  {
    id: "privacy-and-download-safety",
    question: "Does Gaan track listening or analytics, and where are official builds hosted?",
    answer: "Neither this website nor the Gaan apps include advertising SDKs or tracking pixels. Local folders and downloaded tracks stay on your device. Only download installers from this site or our verified GitHub Releases ([Desktop](https://github.com/rumman2004/Gaan-Desktop/releases) · [Android & iOS](https://github.com/rumman2004/Gaan-Rebuild/releases) · [Native Android](https://github.com/rumman2004/Gaan/releases)).",
    category: "account",
  },
  {
    id: "local-file-support",
    question: "Can I play my own audio files, and which formats work?",
    answer: "Yes. Point Gaan at local folders on Windows, macOS, Android or iOS to index formats including MP3, AAC/M4A, FLAC, ALAC, WAV, AIFF, OGG Vorbis and Opus, complete with embedded cover artwork and metadata tags.",
    category: "library",
  },
  {
    id: "online-listening-offline",
    question: "Does Gaan work offline without an internet connection?",
    answer: "Streaming discovery and Rooms require an internet connection. Local music stored on your device and any songs downloaded for offline listening work anytime without internet access.",
    category: "playback",
  },
  {
    id: "spotify-playlist-import",
    question: "Can I import playlists from Spotify?",
    answer: "Yes. Paste a public Spotify or YouTube Music playlist URL or link your Spotify profile inside **Gaan Mobile** / **Gaan Desktop** to match your playlists cleanly.",
    category: "library",
  },
  {
    id: "gaan-rooms",
    question: "How does listening together in Gaan Rooms work?",
    answer: "Rooms let friends listen together in real-time synchronization across Desktop & Mobile. Sign into a free Gaan account, create or join a Room, and control a shared queue together.",
    category: "rooms",
  },
  {
    id: "lyrics-sources",
    question: "Where do synchronized lyrics come from?",
    answer: "Gaan queries open lyrics providers including LRCLIB alongside public lyrics databases, supporting multilingual / RTL scripts and +/- millisecond timing offset adjustments.",
    category: "playback",
  },
  {
    id: "official-downloads",
    question: "Where can I verify release checksums and changelogs?",
    answer: "Every release card in the Downloads section links directly to GitHub release notes and publishes `SHA256SUMS.txt` verification hashes for Android & iOS mobile releases: [Desktop](https://github.com/rumman2004/Gaan-Desktop/releases) · [Mobile (Android & iOS)](https://github.com/rumman2004/Gaan-Rebuild/releases) · [Native Android](https://github.com/rumman2004/Gaan/releases).",
    category: "installation",
  },
];
