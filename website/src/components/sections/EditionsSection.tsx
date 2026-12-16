import { Check, ExternalLink } from "@/components/ui/animated-icons";
import { GithubIcon as AnimatedGithub } from "../ui/github";
import { DownloadIcon as AnimatedDownload } from "../ui/download";
import { Section } from "../shared/Section";
import { Container } from "../shared/Container";
import { SectionHeader } from "../shared/SectionHeader";
import { Card } from "../ui/Card";
import { Badge } from "../ui/Badge";
import { PlatformIcon, type SupportedPlatform } from "../shared/PlatformIcon";
import { GAAN_EDITIONS, GAAN_EDITION_ORDER, type AppEdition } from "../../data/apps";
import { useReleases } from "../../lib/releases";
import { CARD_BACKGROUNDS } from "../backgrounds/placements";

export interface EditionsSectionProps {
  onSelectForShowcase?: (edition: AppEdition) => void;
  onSelectForDownload?: (edition: AppEdition) => void;
}

const EDITION_ICON: Record<AppEdition, SupportedPlatform> = {
  desktop: "desktop",
  mobile: "mobile",
  kotlin: "android",
};

export function EditionsSection({
  onSelectForShowcase,
  onSelectForDownload,
}: EditionsSectionProps) {
  const releases = useReleases();

  const getVersionTag = (id: AppEdition): string => {
    if (id === "desktop") return releases.desktop.tag;
    if (id === "mobile") return releases.mobile.tag;
    return releases.kotlin.tag;
  };

  return (
    <Section
      id="editions"
      className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/25 py-12 sm:py-16 lg:py-24"
    >
      <Container variant="wide">
        <SectionHeader
          eyebrow="THREE APPLICATIONS"
          title="Purpose-built for every platform."
          description="Three dedicated open-source codebases engineered cleanly for each environment: Desktop & Mac, Cross-Platform Mobile (Android & iOS), and Native Android."
          className="mb-8 sm:mb-12"
        />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
          {GAAN_EDITION_ORDER.map((editionId) => {
            const edition = GAAN_EDITIONS[editionId];
            const versionTag = getVersionTag(editionId);

            return (
              <Card
                key={edition.id}
                variant="outlined"
                backgroundEffect={
                  CARD_BACKGROUNDS.editions[
                    edition.divisionLabel as keyof typeof CARD_BACKGROUNDS.editions
                  ]
                }
                className="flex flex-col justify-between p-5 sm:p-7 hover:border-[var(--border-strong)] transition-colors"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3 mb-5">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="size-11 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-center shrink-0 text-[var(--text-primary)]">
                        <PlatformIcon platform={EDITION_ICON[edition.id]} size={20} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                          {edition.divisionLabel}
                        </p>
                        <h3 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--text-primary)]">
                          {edition.name}
                        </h3>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <Badge variant="outline" size="sm">
                        {edition.stack}
                      </Badge>
                      <Badge variant="version" size="sm">
                        {versionTag}
                      </Badge>
                    </div>
                  </div>

                  {/* Description */}
                  <p className="text-sm leading-relaxed text-[var(--text-secondary)] mb-5">
                    {edition.description}
                  </p>

                  {/* Structured Technical Specs */}
                  <dl className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]/45 px-3.5 mb-5 text-xs">
                    {edition.specs.map((spec) => (
                      <div key={spec.label} className="flex items-center justify-between gap-3 py-2">
                        <dt className="text-[var(--text-muted)] shrink-0">{spec.label}</dt>
                        <dd className="font-medium text-[var(--text-primary)] text-right truncate">
                          {spec.value}
                        </dd>
                      </div>
                    ))}
                  </dl>

                  {/* Key Capabilities */}
                  <ul className="space-y-2 mb-6">
                    {edition.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs sm:text-sm text-[var(--text-primary)]"
                      >
                        <Check
                          className="size-4 shrink-0 mt-0.5 text-[var(--success-text)]"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Action Bar */}
                <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2.5">
                  <a
                    href="#downloads"
                    onClick={() => onSelectForDownload?.(edition.id)}
                    className="section-action-primary inline-flex flex-1 min-w-[120px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold hover:opacity-90 transition-opacity"
                  >
                    <AnimatedDownload size={15} className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>Download</span>
                  </a>

                  <a
                    href="#showcase"
                    onClick={() => onSelectForShowcase?.(edition.id)}
                    className="section-action-secondary inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs sm:text-sm font-medium hover:bg-[var(--bg-secondary)] transition-colors"
                  >
                    <span>Screenshots</span>
                  </a>

                  <a
                    href={edition.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${edition.name} GitHub repository`}
                    className="section-action-secondary inline-flex size-9 items-center justify-center rounded-full hover:bg-[var(--bg-secondary)] transition-colors"
                    title={edition.repo}
                  >
                    <AnimatedGithub size={16} className="size-4" aria-hidden="true" />
                  </a>

                  <a
                    href={edition.releasesUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${edition.name} releases on GitHub`}
                    className="section-action-secondary inline-flex size-9 items-center justify-center rounded-full hover:bg-[var(--bg-secondary)] transition-colors"
                    title="Latest releases"
                  >
                    <ExternalLink size={15} className="size-3.5" aria-hidden="true" />
                  </a>
                </div>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}

export default EditionsSection;
