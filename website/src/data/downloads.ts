import { type AppEdition } from "./apps";

export type TargetPlatform = "windows" | "mac" | "android" | "ios";
export type Architecture = "x64" | "arm64" | "universal" | "ipa";

export interface InstallStepItem {
  step: number;
  title: string;
  instruction: string;
}

export interface EditionPackageOption {
  id: string;
  platform: TargetPlatform;
  arch: Architecture;
  label: string;
  shortLabel: string;
  description: string;
  recommended?: boolean;
  isUniversal?: boolean;
  fileExtension: string;
  fallbackUrl: string;
  systemRequirements: string;
  installGuide: InstallStepItem[];
}

export interface EditionDownloadConfig {
  edition: AppEdition;
  displayName: string;
  shortName: string;
  divisionLabel: string;
  stack: string;
  platformsLabel: string;
  badge: string;
  repoUrl: string;
  releasesUrl: string;
  packages: EditionPackageOption[];
}

const WINDOWS_INSTALL_STEPS: InstallStepItem[] = [
  {
    step: 1,
    title: "Download Installer",
    instruction: "Click Download below to save the latest Gaan-Setup.exe Windows installer.",
  },
  {
    step: 2,
    title: "Run Setup",
    instruction: "Open the downloaded .exe. If prompted by Windows SmartScreen, click 'More info' and 'Run anyway'.",
  },
  {
    step: 3,
    title: "Start Listening",
    instruction: "Launch Gaan Desktop from the Start Menu or Desktop shortcut and add your music folders.",
  },
];

const MAC_INSTALL_STEPS: InstallStepItem[] = [
  {
    step: 1,
    title: "Download Disk Image",
    instruction: "Select Apple Silicon (M-series) or Intel x86_64, then download the .dmg disk image.",
  },
  {
    step: 2,
    title: "Move to Applications",
    instruction: "Mount the downloaded .dmg image and drag Gaan.app into your Applications folder.",
  },
  {
    step: 3,
    title: "Confirm First Launch",
    instruction: "If macOS Gatekeeper prompts on first launch, open System Settings > Privacy & Security and click 'Open Anyway'.",
  },
];

const MOBILE_ANDROID_INSTALL_STEPS: InstallStepItem[] = [
  {
    step: 1,
    title: "Download Universal APK",
    instruction: "Download the recommended Universal APK (supports every Android CPU architecture) to your phone or tablet.",
  },
  {
    step: 2,
    title: "Allow App Installation",
    instruction: "If prompted by Android, allow your browser or file manager to install packages from unknown sources.",
  },
  {
    step: 3,
    title: "Install & Launch",
    instruction: "Tap Install, grant optional local storage permission for offline files, and enjoy Gaan on mobile.",
  },
];

const MOBILE_IOS_INSTALL_STEPS: InstallStepItem[] = [
  {
    step: 1,
    title: "Download Unsigned IPA",
    instruction: "Download the latest Gaan-IOS.ipa release file to your iPhone, iPad, Mac, or PC.",
  },
  {
    step: 2,
    title: "Sideload via Signing Tool",
    instruction: "Import the .ipa package into AltStore, SideStore, Sideloadly, or TrollStore and sign it.",
  },
  {
    step: 3,
    title: "Trust & Open",
    instruction: "On iOS, navigate to Settings > General > VPN & Device Management to trust the profile, then open Gaan.",
  },
];

const KOTLIN_INSTALL_STEPS: InstallStepItem[] = [
  {
    step: 1,
    title: "Download Universal APK",
    instruction: "Download the recommended Universal Gaan.apk package compatible with all Android devices.",
  },
  {
    step: 2,
    title: "Allow Unknown Sources",
    instruction: "Permit your browser or file explorer to install APK packages in Android settings if prompted.",
  },
  {
    step: 3,
    title: "Install Native Kotlin App",
    instruction: "Tap Install, grant audio file access for local library scanning, and start streaming.",
  },
];

export const DOWNLOAD_EDITIONS: Record<AppEdition, EditionDownloadConfig> = {
  desktop: {
    edition: "desktop",
    displayName: "Gaan Desktop",
    shortName: "Desktop & Mac",
    divisionLabel: "Desktop & Mac",
    stack: "Electron + React",
    platformsLabel: "Windows & macOS",
    badge: "Desktop & Mac",
    repoUrl: "https://github.com/rumman2004/Gaan-Desktop",
    releasesUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
    packages: [
      {
        id: "win-x64",
        platform: "windows",
        arch: "x64",
        label: "Windows 64-bit (.exe)",
        shortLabel: "Windows (.exe)",
        description: "Standard installer for Windows 10 & Windows 11 (Intel / AMD 64-bit)",
        recommended: true,
        isUniversal: true,
        fileExtension: ".exe",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
        systemRequirements: "Windows 10 (version 1903+) or Windows 11. 4 GB RAM, 200 MB free disk space.",
        installGuide: WINDOWS_INSTALL_STEPS,
      },
      {
        id: "mac-arm64",
        platform: "mac",
        arch: "arm64",
        label: "macOS Apple Silicon (.dmg)",
        shortLabel: "macOS Apple Silicon",
        description: "Native build for Apple Silicon M1, M2, M3 & M4 Macs",
        recommended: true,
        fileExtension: ".dmg",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
        systemRequirements: "macOS Monterey (12.0) or later on Apple Silicon (M1–M4).",
        installGuide: MAC_INSTALL_STEPS,
      },
      {
        id: "mac-x64",
        platform: "mac",
        arch: "x64",
        label: "macOS Intel x86_64 (.dmg)",
        shortLabel: "macOS Intel",
        description: "Native build for Intel-based MacBooks, iMacs, and Mac Pros",
        recommended: false,
        fileExtension: ".dmg",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
        systemRequirements: "macOS Monterey (12.0) or later on Intel x86_64 Macs.",
        installGuide: MAC_INSTALL_STEPS,
      },
    ],
  },
  mobile: {
    edition: "mobile",
    displayName: "Gaan Mobile",
    shortName: "Android & iOS",
    divisionLabel: "Android & iOS",
    stack: "React Native + Expo",
    platformsLabel: "Android & iOS",
    badge: "Cross-Platform",
    repoUrl: "https://github.com/rumman2004/Gaan-Rebuild",
    releasesUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
    packages: [
      {
        id: "mobile-android-universal",
        platform: "android",
        arch: "universal",
        label: "Android Universal (.apk)",
        shortLabel: "Android Universal",
        description: "Universal package (arm64-v8a + armeabi-v7a) for all Android phones & tablets",
        recommended: true,
        isUniversal: true,
        fileExtension: ".apk",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
        systemRequirements: "Android 7.0 (Nougat) or later across all supported phone & tablet architectures.",
        installGuide: MOBILE_ANDROID_INSTALL_STEPS,
      },
      {
        id: "mobile-android-arm64",
        platform: "android",
        arch: "arm64",
        label: "Android ARM64-v8a (.apk)",
        shortLabel: "Android ARM64",
        description: "Compact build targeting modern 64-bit ARM64 Android devices only",
        recommended: false,
        fileExtension: ".apk",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
        systemRequirements: "Android 7.0 (Nougat) or later with 64-bit arm64-v8a CPU.",
        installGuide: MOBILE_ANDROID_INSTALL_STEPS,
      },
      {
        id: "mobile-ios-ipa",
        platform: "ios",
        arch: "ipa",
        label: "iOS & iPadOS (.ipa)",
        shortLabel: "iOS (.ipa)",
        description: "Unsigned .ipa — sideload with AltStore, SideStore, Sideloadly or TrollStore",
        recommended: false,
        fileExtension: ".ipa",
        fallbackUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
        systemRequirements: "iOS / iPadOS 16.4 or later. Install via AltStore, SideStore, Sideloadly, or TrollStore.",
        installGuide: MOBILE_IOS_INSTALL_STEPS,
      },
    ],
  },
  kotlin: {
    edition: "kotlin",
    displayName: "Gaan",
    shortName: "Native Android",
    divisionLabel: "Native Android",
    stack: "Kotlin",
    platformsLabel: "Android only",
    badge: "Android Only",
    repoUrl: "https://github.com/rumman2004/Gaan",
    releasesUrl: "https://github.com/rumman2004/Gaan/releases/latest",
    packages: [
      {
        id: "kotlin-universal",
        platform: "android",
        arch: "universal",
        label: "Android Universal (Gaan.apk)",
        shortLabel: "Universal APK",
        description: "Universal native Kotlin APK compatible with all Android CPU architectures",
        recommended: true,
        isUniversal: true,
        fileExtension: ".apk",
        fallbackUrl: "https://github.com/rumman2004/Gaan/releases/latest/download/Gaan.apk",
        systemRequirements: "Android 8.0 (Oreo) or later across all phones, tablets, and Android DAPs.",
        installGuide: KOTLIN_INSTALL_STEPS,
      },
      {
        id: "kotlin-arm64",
        platform: "android",
        arch: "arm64",
        label: "Android ARM64-v8a (.apk)",
        shortLabel: "ARM64 APK",
        description: "Slimmer native Kotlin build optimized for 64-bit ARM64 Android devices",
        recommended: false,
        fileExtension: ".apk",
        fallbackUrl: "https://github.com/rumman2004/Gaan/releases/latest/download/Gaan-arm64.apk",
        systemRequirements: "Android 8.0 (Oreo) or later on 64-bit arm64-v8a Android hardware.",
        installGuide: KOTLIN_INSTALL_STEPS,
      },
    ],
  },
};

export interface PlatformDownloadInfo {
  platform: TargetPlatform;
  displayName: string;
  badge: string;
  icon: string;
  architectures: {
    arch: Architecture;
    label: string;
    description: string;
    recommended?: boolean;
    fileExtension: string;
    downloadUrl: string;
  }[];
  systemRequirements: string;
  installGuide: InstallStepItem[];
}

export const DOWNLOAD_PLATFORMS: Record<TargetPlatform, PlatformDownloadInfo> = {
  windows: {
    platform: "windows",
    displayName: "Windows",
    badge: "Windows 10 / 11",
    icon: "windows",
    architectures: DOWNLOAD_EDITIONS.desktop.packages
      .filter((p) => p.platform === "windows")
      .map((p) => ({
        arch: p.arch,
        label: p.label,
        description: p.description,
        recommended: p.recommended,
        fileExtension: p.fileExtension,
        downloadUrl: p.fallbackUrl,
      })),
    systemRequirements: DOWNLOAD_EDITIONS.desktop.packages[0].systemRequirements,
    installGuide: WINDOWS_INSTALL_STEPS,
  },
  mac: {
    platform: "mac",
    displayName: "macOS",
    badge: "macOS 12+",
    icon: "mac",
    architectures: DOWNLOAD_EDITIONS.desktop.packages
      .filter((p) => p.platform === "mac")
      .map((p) => ({
        arch: p.arch,
        label: p.label,
        description: p.description,
        recommended: p.recommended,
        fileExtension: p.fileExtension,
        downloadUrl: p.fallbackUrl,
      })),
    systemRequirements: "macOS Monterey (12.0) or later. Compatible with Apple Silicon & Intel Macs.",
    installGuide: MAC_INSTALL_STEPS,
  },
  android: {
    platform: "android",
    displayName: "Android",
    badge: "Android 7.0+",
    icon: "android",
    architectures: DOWNLOAD_EDITIONS.mobile.packages
      .filter((p) => p.platform === "android")
      .map((p) => ({
        arch: p.arch,
        label: p.label,
        description: p.description,
        recommended: p.recommended,
        fileExtension: p.fileExtension,
        downloadUrl: p.fallbackUrl,
      })),
    systemRequirements: "Android 7.0+ (Cross-Platform Mobile) or Android 8.0+ (Native Kotlin).",
    installGuide: MOBILE_ANDROID_INSTALL_STEPS,
  },
  ios: {
    platform: "ios",
    displayName: "iOS",
    badge: "iOS 16.4+",
    icon: "ios",
    architectures: DOWNLOAD_EDITIONS.mobile.packages
      .filter((p) => p.platform === "ios")
      .map((p) => ({
        arch: p.arch,
        label: p.label,
        description: p.description,
        recommended: p.recommended,
        fileExtension: p.fileExtension,
        downloadUrl: p.fallbackUrl,
      })),
    systemRequirements: "iOS / iPadOS 16.4 or later via AltStore, SideStore, Sideloadly or TrollStore.",
    installGuide: MOBILE_IOS_INSTALL_STEPS,
  },
};
