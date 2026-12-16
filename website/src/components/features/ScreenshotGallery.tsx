import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { SegmentedControl } from "../ui/SegmentedControl";
import FlexCarousel from "../ui/FlexCarousel";
import { Lightbox } from "../ui/Lightbox";
import { Card } from "../ui/Card";
import {
  DESKTOP_SCREENSHOTS,
  KOTLIN_SCREENSHOTS,
  CROSSPLATFORM_SCREENSHOTS,
  EXPECTED_REBUILD_SCREENSHOTS,
  CATEGORY_LABELS,
  type DeviceType,
  type ShowcaseEdition,
  type ScreenshotCategory,
} from "../../data/screenshots";
import { GAAN_EDITIONS } from "../../data/apps";
import {
  Monitor,
  Smartphone,
  Layers,
  Home,
  PlayCircle,
  Quote,
  Music2,
  BarChart3,
  Users,
  Settings,
  Palette,
  ExternalLink,
  Folder,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  type LucideIcon,
} from "@/components/ui/animated-icons";

const CATEGORY_ICONS: Record<ScreenshotCategory, LucideIcon> = {
  home: Home,
  player: PlayCircle,
  lyrics: Quote,
  library: Music2,
  insights: BarChart3,
  rooms: Users,
  settings: Settings,
  themes: Palette,
};

type Breakpoint = "mobile" | "tablet" | "desktop";

function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>("desktop");
  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      setBp(w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop");
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return bp;
}

// Stage height (px), card height (fraction of stage) and gap (px) per device and breakpoint.
const LAYOUT: Record<DeviceType, Record<Breakpoint, { height: number; cardHeight: number; gap: number }>> = {
  desktop: {
    mobile: { height: 260, cardHeight: 0.68, gap: 10 },
    tablet: { height: 400, cardHeight: 0.56, gap: 12 },
    desktop: { height: 540, cardHeight: 0.5, gap: 12 },
  },
  mobile: {
    mobile: { height: 440, cardHeight: 0.82, gap: 16 },
    tablet: { height: 520, cardHeight: 0.8, gap: 20 },
    desktop: { height: 600, cardHeight: 0.8, gap: 20 },
  },
};

export interface ScreenshotGalleryProps {
  edition?: ShowcaseEdition;
  onEditionChange?: (edition: ShowcaseEdition) => void;
  className?: string;
}

export function ScreenshotGallery({
  edition: controlledEdition,
  onEditionChange,
  className,
}: ScreenshotGalleryProps) {
  const [internalEdition, setInternalEdition] = useState<ShowcaseEdition>("desktop");
  const edition = controlledEdition ?? internalEdition;

  const [index, setIndex] = useState(0);
  const [jump, setJump] = useState<{ index: number; id: number } | undefined>();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    setIndex(0);
    setJump(undefined);
    setLightboxIndex(null);
  }, [edition]);

  const items =
    edition === "desktop"
      ? DESKTOP_SCREENSHOTS
      : edition === "mobile"
        ? CROSSPLATFORM_SCREENSHOTS
        : KOTLIN_SCREENSHOTS;

  const editionMeta = GAAN_EDITIONS[edition];
  const device: DeviceType = edition === "desktop" ? "desktop" : "mobile";
  const bp = useBreakpoint();
  const layout = LAYOUT[device][bp];

  const active = items[index] ?? items[0];

  const flexItems = useMemo(
    () => items.map((i) => ({ src: i.src, alt: i.title, title: i.title, subtitle: i.badge })),
    [items]
  );

  const tabs = useMemo(() => {
    const seen = new Set<ScreenshotCategory>();
    items.forEach((i) => seen.add(i.category));
    return [...seen];
  }, [items]);

  const jumpTo = (i: number) => setJump((prev) => ({ index: i, id: (prev?.id ?? 0) + 1 }));

  const lightboxImages = items.map((item) => ({
    src: item.src,
    alt: item.title,
    title: item.title,
    category: `${editionMeta.divisionLabel} (${editionMeta.stack}) • ${CATEGORY_LABELS[item.category]}`,
  }));

  const handleSelectEdition = (next: ShowcaseEdition) => {
    if (controlledEdition === undefined) {
      setInternalEdition(next);
    }
    onEditionChange?.(next);
  };

  return (
    <div className={cn("w-full flex flex-col items-center", className)}>
      {/* 3 Edition Selector Options */}
      <SegmentedControl<ShowcaseEdition>
        value={edition}
        onChange={handleSelectEdition}
        options={[
          {
            value: "desktop",
            label: "Desktop & Mac",
            ariaLabel: "Desktop & Mac (Electron + React for Windows & macOS)",
            icon: <Monitor className="size-4" />,
          },
          {
            value: "mobile",
            label: "Android & iOS",
            ariaLabel: "Android & iOS Cross-Platform (React Native + Expo)",
            icon: <Layers className="size-4" />,
          },
          {
            value: "kotlin",
            label: "Native Android",
            ariaLabel: "Gaan Native Android (Kotlin)",
            icon: <Smartphone className="size-4" />,
          },
        ]}
        className="mb-4 max-w-full"
      />

      {/* Active Edition Context Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs text-[var(--text-secondary)]">
        <span className="font-semibold text-[var(--text-primary)]">{editionMeta.name}</span>
        <span aria-hidden="true">·</span>
        <span>{editionMeta.stack}</span>
        <span aria-hidden="true">·</span>
        <span>{editionMeta.platformsLabel}</span>
        <span aria-hidden="true">·</span>
        <a
          href={editionMeta.repoUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:underline"
        >
          <span>{editionMeta.repo}</span>
          <ExternalLink className="size-3" />
        </a>
      </div>

      {items.length > 0 && active ? (
        <>
          {/* FlexCarousel fills its parent, so the parent needs an explicit height */}
          <div className="relative w-full" style={{ height: layout.height }}>
            <FlexCarousel
              key={edition}
              items={flexItems}
              jumpTo={jump}
              onChange={(i) => setIndex(i)}
              onSelect={(i) => setLightboxIndex(i)}
              preset="liquid"
              intro="rise"
              cardHeight={layout.cardHeight}
              gap={layout.gap}
              squeeze={0.2}
              fit="natural"
              radius={14}
              focusOnClick={false}
              captions={false}
              captureWheel={false}
              responsive
              autoplay={false}
            />
          </div>

          <div
            key={active.id}
            className="mb-8 mt-2 min-h-[7.5rem] max-w-2xl text-center animate-in fade-in duration-300"
          >
            {/* Slide counter + previous / next / expand controls */}
            <div className="mb-3 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => jumpTo((index - 1 + items.length) % items.length)}
                aria-label="Previous screenshot"
                className="inline-flex size-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <ChevronLeft className="size-4" />
              </button>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                {active.badge ? `${active.badge} · ` : ""}
                {index + 1} / {items.length}
              </span>

              <button
                type="button"
                onClick={() => jumpTo((index + 1) % items.length)}
                aria-label="Next screenshot"
                className="inline-flex size-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <ChevronRight className="size-4" />
              </button>

              <button
                type="button"
                onClick={() => setLightboxIndex(index)}
                aria-label={`Open ${active.title} in fullscreen`}
                title="View fullscreen"
                className="inline-flex size-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <Maximize2 className="size-3.5" />
              </button>
            </div>

            <h3 className="text-lg font-bold text-[var(--text-primary)] sm:text-xl">
              {active.title}
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
              {active.description}
            </p>
            <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] sm:text-sm">
              {active.highlights.map((h) => (
                <li key={h} className="flex items-center gap-1.5">
                  <span className="size-1 rounded-full bg-[var(--text-secondary)]" aria-hidden />
                  {h}
                </li>
              ))}
            </ul>
          </div>

          <div role="tablist" aria-label="Screenshot categories" className="w-full max-w-full overflow-x-auto scrollbar-none">
            <div className="mx-auto flex w-max gap-2 px-1 py-1">
              {tabs.map((cat) => {
                const Icon = CATEGORY_ICONS[cat];
                const isActive = cat === active.category;
                return (
                  <button
                    key={cat}
                    ref={(el) => {
                      tabRefs.current[cat] = el;
                    }}
                    role="tab"
                    type="button"
                    aria-selected={isActive}
                    onClick={() => jumpTo(Math.max(0, items.findIndex((i) => i.category === cat)))}
                    className={cn(
                      "inline-flex h-11 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--text-primary)] sm:px-5",
                      isActive
                        ? "border-transparent bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
                        : "border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    {CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>
          </div>

          <Lightbox
            images={lightboxImages}
            currentIndex={lightboxIndex ?? 0}
            isOpen={lightboxIndex !== null}
            onClose={() => setLightboxIndex(null)}
            onNavigate={(i) => {
              setLightboxIndex(i);
              jumpTo(i);
            }}
          />
        </>
      ) : (
        <Card
          variant="outlined"
          className="w-full max-w-4xl p-6 sm:p-10 bg-[var(--bg-secondary)]/45 border-[var(--border-default)]"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[var(--border-subtle)]">
            <div className="flex items-start gap-3.5">
              <div className="size-11 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 text-[var(--text-primary)]">
                <Folder className="size-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Gaan Mobile Screenshots Gallery
                </h3>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
                  Add React Native + Expo screenshots for Android &amp; iOS to display them here.
                </p>
              </div>
            </div>
            <a
              href={GAAN_EDITIONS.mobile.releasesUrl}
              target="_blank"
              rel="noreferrer"
              className="section-action-primary shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold hover:opacity-90"
            >
              <span>Download Mobile</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-6">
            {EXPECTED_REBUILD_SCREENSHOTS.map((spec) => (
              <div
                key={spec.key}
                className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                    {spec.title}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                    {spec.badge} · {CATEGORY_LABELS[spec.category]}
                  </div>
                </div>
                <code className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]">
                  {spec.recommendedFilename}
                </code>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
