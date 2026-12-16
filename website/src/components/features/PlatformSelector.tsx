import { cn } from "../../lib/utils";
import { PlatformIcon, type SupportedPlatform } from "../shared/PlatformIcon";
import { GAAN_EDITIONS, GAAN_EDITION_ORDER, type AppEdition } from "../../data/apps";

export interface PlatformSelectorProps {
  selected: AppEdition;
  onChange: (edition: AppEdition) => void;
  className?: string;
}

const EDITION_ICONS: Record<AppEdition, SupportedPlatform> = {
  desktop: "desktop",
  mobile: "mobile",
  kotlin: "android",
};

export function PlatformSelector({
  selected,
  onChange,
  className,
}: PlatformSelectorProps) {
  return (
    <div
      role="tablist"
      aria-label="Choose Gaan app division"
      className={cn("grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 w-full", className)}
    >
      {GAAN_EDITION_ORDER.map((editionId) => {
        const info = GAAN_EDITIONS[editionId];
        const isSelected = selected === editionId;
        return (
          <button
            key={editionId}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onChange(editionId)}
            className={cn(
              "min-h-0 sm:min-h-[118px] flex flex-row sm:flex-col items-center justify-between sm:justify-center gap-3 sm:gap-1 px-3.5 py-3 sm:p-5 rounded-xl sm:rounded-2xl border transition-all duration-200 cursor-pointer select-none text-left sm:text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]",
              isSelected
                ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border-[var(--btn-primary-bg)] shadow-md"
                : "bg-[var(--bg-card)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-default)]"
            )}
          >
            <div className="flex flex-row sm:flex-col items-center gap-3 sm:gap-1 min-w-0">
              <div
                className={cn(
                  "size-9 sm:size-8 rounded-lg sm:rounded-none flex items-center justify-center shrink-0 sm:mb-1",
                  isSelected
                    ? "bg-white/15 sm:bg-transparent"
                    : "bg-[var(--bg-secondary)] sm:bg-transparent"
                )}
              >
                <PlatformIcon platform={EDITION_ICONS[editionId]} size={19} />
              </div>
              <div className="min-w-0 flex flex-col sm:items-center">
                <span className="text-sm sm:text-base font-bold tracking-tight truncate">
                  {info.divisionLabel}
                </span>
                <span
                  className={cn(
                    "text-[11px] font-medium truncate",
                    isSelected ? "opacity-85" : "text-[var(--text-muted)]"
                  )}
                >
                  {info.stack}
                </span>
              </div>
            </div>
            <span
              className={cn(
                "text-[10px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 sm:mt-1",
                isSelected
                  ? "bg-[var(--selected-chip-bg)] text-[var(--btn-primary-text)]"
                  : "bg-[var(--bg-tertiary)] text-[var(--text-muted)]"
              )}
            >
              {info.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
