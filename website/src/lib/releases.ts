import { useState, useEffect } from "react";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface ReleaseData {
  tag: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  assets: ReleaseAsset[];
  loading: boolean;
}

export interface ReleasesState {
  desktop: ReleaseData & {
    windowsExeUrl: string;
    macArm64DmgUrl: string;
    macX64DmgUrl: string;
  };
  mobile: ReleaseData & {
    androidArm64Url: string;
    androidUniversalUrl: string;
    iosIpaUrl: string;
    checksumsUrl?: string;
  };
  kotlin: ReleaseData & {
    apkArm64Url: string;
    apkUniversalUrl: string;
  };
}

const FALLBACK_DESKTOP: ReleasesState["desktop"] = {
  tag: "Latest release",
  name: "Gaan Desktop",
  publishedAt: "",
  htmlUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
  assets: [],
  loading: false,
  windowsExeUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
  macArm64DmgUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
  macX64DmgUrl: "https://github.com/rumman2004/Gaan-Desktop/releases/latest",
};

const FALLBACK_MOBILE: ReleasesState["mobile"] = {
  tag: "Latest release",
  name: "Gaan Mobile",
  publishedAt: "",
  htmlUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
  assets: [],
  loading: false,
  androidArm64Url: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
  androidUniversalUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
  iosIpaUrl: "https://github.com/rumman2004/Gaan-Rebuild/releases/latest",
};

const FALLBACK_KOTLIN: ReleasesState["kotlin"] = {
  tag: "Latest release",
  name: "Gaan (Native Android)",
  publishedAt: "",
  htmlUrl: "https://github.com/rumman2004/Gaan/releases/latest",
  assets: [],
  loading: false,
  apkArm64Url: "https://github.com/rumman2004/Gaan/releases/latest",
  apkUniversalUrl: "https://github.com/rumman2004/Gaan/releases/latest",
};

const CACHE_KEY = "gaan_releases_cache_v4";
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface CachedData {
  timestamp: number;
  desktop: ReleasesState["desktop"];
  mobile: ReleasesState["mobile"];
  kotlin: ReleasesState["kotlin"];
}

function mapAssets(raw: unknown): ReleaseAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((a: { name: string; browser_download_url: string; size: number }) => ({
    name: a.name,
    browser_download_url: a.browser_download_url,
    size: a.size,
  }));
}

export function useReleases(enabled = true) {
  const [releases, setReleases] = useState<ReleasesState>({
    desktop: { ...FALLBACK_DESKTOP, loading: true },
    mobile: { ...FALLBACK_MOBILE, loading: true },
    kotlin: { ...FALLBACK_KOTLIN, loading: true },
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        const parsed: CachedData = JSON.parse(cached);
        if (
          Date.now() - parsed.timestamp < CACHE_TTL_MS &&
          parsed.mobile &&
          parsed.desktop &&
          parsed.kotlin
        ) {
          setReleases({
            desktop: { ...parsed.desktop, loading: false },
            mobile: { ...parsed.mobile, loading: false },
            kotlin: { ...parsed.kotlin, loading: false },
          });
          return;
        }
      }
    } catch {
      // Ignore cache read errors
    }

    async function fetchReleases() {
      let desktopResult = FALLBACK_DESKTOP;
      let mobileResult = FALLBACK_MOBILE;
      let kotlinResult = FALLBACK_KOTLIN;

      const headers = { Accept: "application/vnd.github+json" };

      const [kotlinRes, desktopRes, mobileRes] = await Promise.allSettled([
        fetch("https://api.github.com/repos/rumman2004/Gaan/releases/latest", { headers }),
        fetch("https://api.github.com/repos/rumman2004/Gaan-Desktop/releases/latest", { headers }),
        fetch("https://api.github.com/repos/rumman2004/Gaan-Rebuild/releases/latest", { headers }),
      ]);

      // 1. Gaan (Native Android - Kotlin)
      if (kotlinRes.status === "fulfilled" && kotlinRes.value.ok) {
        try {
          const data = await kotlinRes.value.json();
          const tag = data.tag_name || FALLBACK_KOTLIN.tag;
          const assets = mapAssets(data.assets);
          const arm64Asset = assets.find((a) => a.name.toLowerCase().includes("arm64") && a.name.toLowerCase().endsWith(".apk"));
          const universalAsset = assets.find((a) => a.name.toLowerCase() === "gaan.apk");
          const fallbackUrl = data.html_url || FALLBACK_KOTLIN.htmlUrl;

          kotlinResult = {
            tag,
            name: data.name || `Gaan Android ${tag}`,
            publishedAt: data.published_at || FALLBACK_KOTLIN.publishedAt,
            htmlUrl: fallbackUrl,
            assets,
            loading: false,
            apkArm64Url: arm64Asset ? arm64Asset.browser_download_url : fallbackUrl,
            apkUniversalUrl: universalAsset ? universalAsset.browser_download_url : fallbackUrl,
          };
        } catch (err) {
          console.warn("Could not parse native Android release:", err);
        }
      }

      // 2. Gaan Desktop (Electron + React - Windows & macOS)
      if (desktopRes.status === "fulfilled" && desktopRes.value.ok) {
        try {
          const data = await desktopRes.value.json();
          const tag = data.tag_name || FALLBACK_DESKTOP.tag;
          const assets = mapAssets(data.assets);
          const exeAsset = assets.find((a) => a.name.toLowerCase().endsWith(".exe"));
          const macArmAsset = assets.find((a) => a.name.toLowerCase().endsWith(".dmg") && a.name.toLowerCase().includes("arm64"));
          const macX64Asset = assets.find((a) => a.name.toLowerCase().endsWith(".dmg") && a.name.toLowerCase().includes("x64"));
          const fallbackUrl = data.html_url || FALLBACK_DESKTOP.htmlUrl;

          desktopResult = {
            tag,
            name: data.name || `Gaan Desktop ${tag}`,
            publishedAt: data.published_at || FALLBACK_DESKTOP.publishedAt,
            htmlUrl: fallbackUrl,
            assets,
            loading: false,
            windowsExeUrl: exeAsset ? exeAsset.browser_download_url : fallbackUrl,
            macArm64DmgUrl: macArmAsset ? macArmAsset.browser_download_url : fallbackUrl,
            macX64DmgUrl: macX64Asset ? macX64Asset.browser_download_url : fallbackUrl,
          };
        } catch (err) {
          console.warn("Could not parse desktop release:", err);
        }
      }

      // 3. Gaan Mobile (React Native + Expo - Android & iOS)
      if (mobileRes.status === "fulfilled" && mobileRes.value.ok) {
        try {
          const data = await mobileRes.value.json();
          const tag = data.tag_name || FALLBACK_MOBILE.tag;
          const assets = mapAssets(data.assets);
          const arm64Apk = assets.find((a) => a.name.toLowerCase().endsWith(".apk") && a.name.toLowerCase().includes("arm64"));
          const universalApk = assets.find((a) => a.name.toLowerCase().endsWith(".apk") && !a.name.toLowerCase().includes("arm64"));
          const ipaAsset = assets.find((a) => a.name.toLowerCase().endsWith(".ipa"));
          const checksumsAsset = assets.find((a) => a.name.toLowerCase() === "sha256sums.txt");
          const fallbackUrl = data.html_url || FALLBACK_MOBILE.htmlUrl;

          mobileResult = {
            tag,
            name: data.name || `Gaan Mobile ${tag}`,
            publishedAt: data.published_at || FALLBACK_MOBILE.publishedAt,
            htmlUrl: fallbackUrl,
            assets,
            loading: false,
            androidArm64Url: arm64Apk ? arm64Apk.browser_download_url : fallbackUrl,
            androidUniversalUrl: universalApk ? universalApk.browser_download_url : fallbackUrl,
            iosIpaUrl: ipaAsset ? ipaAsset.browser_download_url : fallbackUrl,
            checksumsUrl: checksumsAsset?.browser_download_url,
          };
        } catch (err) {
          console.warn("Could not parse mobile cross-platform release:", err);
        }
      }

      if (!cancelled) {
        setReleases({
          desktop: desktopResult,
          mobile: mobileResult,
          kotlin: kotlinResult,
        });

        try {
          const cachePayload: CachedData = {
            timestamp: Date.now(),
            desktop: desktopResult,
            mobile: mobileResult,
            kotlin: kotlinResult,
          };
          localStorage.setItem(CACHE_KEY, JSON.stringify(cachePayload));
        } catch {
          // ignore cache write error
        }
      }
    }

    fetchReleases();

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return releases;
}
