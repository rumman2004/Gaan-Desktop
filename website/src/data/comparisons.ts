export interface ComparisonMetric {
  feature: string;
  gaan: string | boolean;
  commercialStreaming: string | boolean;
  highlight?: boolean;
}

export const COMPARISONS: ComparisonMetric[] = [
  { feature: "Price", gaan: "Free, every feature", commercialStreaming: "Full experience often requires a subscription", highlight: true },
  { feature: "Ads", gaan: "No ads", commercialStreaming: "Free tiers may include ads", highlight: true },
  { feature: "Source code", gaan: "Open source across Desktop, Mobile & Kotlin (GPL-3.0)", commercialStreaming: "Proprietary / closed source" },
  { feature: "Local files", gaan: "First-class library support on desktop & mobile", commercialStreaming: "Support varies by app" },
  { feature: "Your data", gaan: "Portable JSON backups & optional cloud sync", commercialStreaming: "Often account-bound" },
  { feature: "Platforms", gaan: "Windows, macOS, Android & iOS", commercialStreaming: "Platforms vary by service" },
];

export const HONEST_LIMITATIONS = [
  { title: "Online sources need a connection", desc: "Online streaming, search, and Rooms depend on an active connection. Local files and downloaded tracks play fully offline." },
  { title: "Sideloading required on iOS", desc: "The React Native + Expo cross-platform edition provides unsigned .ipa packages for iOS 16.4+, installed via AltStore, SideStore, Sideloadly or TrollStore rather than the App Store." },
];
