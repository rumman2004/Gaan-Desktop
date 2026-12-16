import React from "react";
import { cn } from "../../lib/utils";

export interface SegmentOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  size = "md",
  className,
}: SegmentedControlProps<T>) {
  const sizeMap = {
    sm: "min-h-10 p-1 text-xs sm:min-h-9 sm:p-0.5",
    md: "min-h-11 p-1 text-xs sm:text-sm",
    lg: "min-h-13 p-1.5 text-sm sm:text-base",
  };

  const itemSizeMap = {
    sm: "px-2.5 py-1.5 sm:px-3 sm:py-1",
    md: "px-2.5 py-1.5 sm:px-4 sm:py-1.5",
    lg: "px-4 py-2 sm:px-6",
  };

  return (
    <div
      role="group"
      className={cn(
        "inline-flex max-w-full flex-wrap sm:flex-nowrap items-center justify-center gap-0.5 rounded-2xl sm:rounded-full bg-[var(--bg-secondary)] border border-[var(--border-subtle)] select-none",
        sizeMap[size],
        className
      )}
    >
      {options.map((opt) => {
        const isSelected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={opt.ariaLabel}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl sm:rounded-full font-medium transition-all duration-200 cursor-pointer whitespace-nowrap",
              itemSizeMap[size],
              isSelected
                ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-sm"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              opt.disabled && "opacity-40 pointer-events-none"
            )}
          >
            {opt.icon && <span className="flex items-center justify-center size-3.5 sm:size-4 shrink-0">{opt.icon}</span>}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
