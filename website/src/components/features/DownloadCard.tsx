import { useEffect, useState } from "react";
import { cn } from "../../lib/utils";
import { Card } from "../ui/Card";
import { PlatformSelector } from "./PlatformSelector";
import { DownloadButton } from "./DownloadButton";
import { ReleaseInfo } from "./ReleaseInfo";
import { InstallSteps } from "./InstallSteps";
import { PlatformIcon } from "../shared/PlatformIcon";
import {
  DOWNLOAD_EDITIONS,
  type EditionPackageOption,
  type TargetPlatform,
} from "../../data/downloads";
import { type AppEdition } from "../../data/apps";
import { useReleases, type ReleasesState } from "../../lib/releases";
import { ExternalLink, ShieldCheck } from "@/components/ui/animated-icons";

export interface DownloadCardProps {
  initialPlatform?: TargetPlatform;
  edition?: AppEdition;
  onEditionChange?: (edition: AppEdition) => void;
  onPackageChange?: (pkg: EditionPackageOption) => void;
  releases?: ReleasesState;
  className?: string;
}

export function getDefaultEditionForPlatform(platform: TargetPlatform): AppEdition {
  if (platform === "ios" || platform === "android") return "mobile";
  return "desktop";
}

export function getDefaultPackageId(edition: AppEdition, preferredPlatform?: TargetPlatform): string {
  const packages = DOWNLOAD_EDITIONS[edition].packages;
  if (preferredPlatform) {
    // Prefer universal builds first when matching the visitor's OS
    const exactOsUniversal = packages.find(
      (p) => p.platform === preferredPlatform && p.isUniversal
    );
    if (exactOsUniversal) return exactOsUniversal.id;

    const exactOsRec = packages.find(
      (p) => p.platform === preferredPlatform && p.recommended
    );
    if (exactOsRec) return exactOsRec.id;

    const exactOs = packages.find((p) => p.platform === preferredPlatform);
    if (exactOs) return exactOs.id;
  }

  // Otherwise default to the Universal / Recommended package for the selected edition
  return (
    packages.find((p) => p.isUniversal) ??
    packages.find((p) => p.recommended) ??
    packages[0]
  ).id;
}

export function resolvePackageAssetAndUrl(
  edition: AppEdition,
  pkg: EditionPackageOption,
  releases: ReleasesState
): {
  url: string;
  assetName?: string;
  assetSize?: number;
  version: string;
  publishedAt: string;
  sourceUrl: string;
  checksumsUrl?: string;
} {
  if (edition === "desktop") {
    const rel = releases.desktop;
    const asset =
      pkg.platform === "windows"
        ? rel.assets.find((a) => a.name.toLowerCase().endsWith(".exe"))
        : rel.assets.find(
            (a) =>
              a.name.toLowerCase().endsWith(".dmg") &&
              a.name.toLowerCase().includes(pkg.arch === "arm64" ? "arm64" : "x64")
          );
    const url =
      pkg.platform === "windows"
        ? rel.windowsExeUrl
        : pkg.arch === "arm64"
          ? rel.macArm64DmgUrl
          : rel.macX64DmgUrl;
    return {
      url,
      assetName: asset?.name,
      assetSize: asset?.size,
      version: rel.tag,
      publishedAt: rel.publishedAt,
      sourceUrl: rel.htmlUrl,
    };
  }

  if (edition === "mobile") {
    const rel = releases.mobile;
    const asset =
      pkg.platform === "ios"
        ? rel.assets.find((a) => a.name.toLowerCase().endsWith(".ipa"))
        : pkg.arch === "arm64"
          ? rel.assets.find((a) => a.name.toLowerCase().endsWith(".apk") && a.name.toLowerCase().includes("arm64"))
          : rel.assets.find((a) => a.name.toLowerCase().endsWith(".apk") && !a.name.toLowerCase().includes("arm64"));
    const url =
      pkg.platform === "ios"
        ? rel.iosIpaUrl
        : pkg.arch === "arm64"
          ? rel.androidArm64Url
          : rel.androidUniversalUrl;
    return {
      url,
      assetName: asset?.name,
      assetSize: asset?.size,
      version: rel.tag,
      publishedAt: rel.publishedAt,
      sourceUrl: rel.htmlUrl,
      checksumsUrl: rel.checksumsUrl,
    };
  }

  // Native Android (Kotlin)
  const rel = releases.kotlin;
  const asset = rel.assets.find(
    (a) =>
      a.name.toLowerCase().endsWith(".apk") &&
      (pkg.arch === "arm64" ? a.name.toLowerCase().includes("arm64") : a.name.toLowerCase() === "gaan.apk")
  );
  const url = pkg.arch === "arm64" ? rel.apkArm64Url : rel.apkUniversalUrl;
  return {
    url,
    assetName: asset?.name,
    assetSize: asset?.size,
    version: rel.tag,
    publishedAt: rel.publishedAt,
    sourceUrl: rel.htmlUrl,
  };
}

export function DownloadCard({
  initialPlatform = "windows",
  edition: controlledEdition,
  onEditionChange,
  onPackageChange,
  releases: releaseData,
  className,
}: DownloadCardProps) {
  const [internalEdition, setInternalEdition] = useState<AppEdition>(() =>
    controlledEdition ?? getDefaultEditionForPlatform(initialPlatform)
  );
  const edition = controlledEdition ?? internalEdition;
  const editionInfo = DOWNLOAD_EDITIONS[edition];

  const [packageId, setPackageId] = useState<string>(() =>
    getDefaultPackageId(edition, initialPlatform)
  );

  // Sync package selection when edition changes externally
  useEffect(() => {
    const valid = editionInfo.packages.some((p) => p.id === packageId);
    if (!valid) {
      setPackageId(getDefaultPackageId(edition, initialPlatform));
    }
  }, [edition, editionInfo.packages, initialPlatform, packageId]);

  const fetchedReleases = useReleases(!releaseData);
  const releases = releaseData ?? fetchedReleases;

  const selectedPkg =
    editionInfo.packages.find((p) => p.id === packageId) ?? editionInfo.packages[0];

  useEffect(() => {
    onPackageChange?.(selectedPkg);
  }, [selectedPkg, onPackageChange]);

  const handleEditionSelect = (nextEdition: AppEdition) => {
    if (controlledEdition === undefined) {
      setInternalEdition(nextEdition);
    }
    onEditionChange?.(nextEdition);
    setPackageId(getDefaultPackageId(nextEdition, initialPlatform));
  };

  const resolved = resolvePackageAssetAndUrl(edition, selectedPkg, releases);
  const packageSize = resolved.assetSize
    ? `${(resolved.assetSize / (1024 * 1024)).toFixed(1)} MB`
    : "See release assets";

  return (
    <Card
      variant="outlined"
      style={{ backgroundColor: "color-mix(in srgb, var(--bg-card) 84%, transparent)" }}
      className={cn(
        "p-4 sm:p-8 lg:p-10 border border-[var(--border-default)] shadow-[var(--shadow-hover)] flex flex-col gap-5 sm:gap-9",
        className
      )}
    >
      {/* 1. Three App Divisions Selector */}
      <div className="flex flex-col gap-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          1. Select Platform Edition
        </span>
        <PlatformSelector selected={edition} onChange={handleEditionSelect} />
      </div>

      {/* 2. Package & Architecture Selector */}
      <div className="flex flex-col gap-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          2. Choose Installer Package
        </span>
        <div
          className={cn(
            "grid grid-cols-1 gap-3",
            editionInfo.packages.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"
          )}
        >
          {editionInfo.packages.map((item) => {
            const isSelected = selectedPkg.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setPackageId(item.id)}
                className={cn(
                  "w-full text-left p-4 rounded-xl border transition-all duration-200 cursor-pointer flex items-start justify-between gap-3 select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]",
                  isSelected
                    ? "bg-[var(--bg-secondary)] border-[var(--text-primary)] ring-1 ring-[var(--text-primary)]"
                    : "bg-[var(--bg-card)] border-[var(--border-subtle)] hover:border-[var(--border-default)]"
                )}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <PlatformIcon platform={item.platform} size={15} className="shrink-0 text-[var(--text-primary)]" />
                    <span className="text-sm font-bold text-[var(--text-primary)]">
                      {item.shortLabel}
                    </span>
                    {item.isUniversal && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--success-bg)] text-[var(--success-text)]">
                        Universal
                      </span>
                    )}
                    {item.recommended && !item.isUniversal && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                        Recommended
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                    {item.description}
                  </p>
                </div>

                <div
                  className={cn(
                    "size-4.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5",
                    isSelected
                      ? "border-[var(--btn-primary-bg)]"
                      : "border-[var(--border-default)]"
                  )}
                >
                  {isSelected && (
                    <div className="size-2.5 rounded-full bg-[var(--btn-primary-bg)]" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Primary Download CTA */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 p-5 sm:p-6 rounded-2xl bg-[var(--bg-secondary)]/65 border border-[var(--border-subtle)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <h4 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
              {editionInfo.displayName} · {selectedPkg.shortLabel}
            </h4>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
              {editionInfo.stack}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
            {selectedPkg.label} · {packageSize} · Official GitHub Release
          </p>
          {resolved.checksumsUrl && (
            <a
              href={resolved.checksumsUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              <ShieldCheck className="size-3.5 text-[var(--success-text)]" />
              <span>Verify SHA-256 Checksums (SHA256SUMS.txt)</span>
              <ExternalLink className="size-3" />
            </a>
          )}
        </div>

        <DownloadButton
          label={`Download ${selectedPkg.shortLabel}`}
          sublabel={`${resolved.assetName ?? selectedPkg.fileExtension} · ${packageSize}`}
          href={resolved.url}
          variant="primary"
          size="lg"
          className="w-full sm:w-auto shrink-0"
        />
      </div>

      {/* 4. Release metadata info bar */}
      <ReleaseInfo
        version={resolved.version}
        releaseDate={resolved.publishedAt}
        sourceUrl={resolved.sourceUrl}
      />

      {/* 5. Platform Installation Steps */}
      <InstallSteps
        steps={selectedPkg.installGuide}
        systemRequirements={selectedPkg.systemRequirements}
      />
    </Card>
  );
}
