import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface FilterDropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  count?: number;
  dotColor?: string;
  disabled?: boolean;
}

export interface FilterDropdownProps {
  /** Default label shown when unfiltered or as prefix in multi-select mode. */
  label: string;
  ariaLabel?: string;
  icon?: React.ReactNode;
  options: FilterDropdownOption[];
  /** Single-select mode (default). */
  value?: string;
  onChange?: (value: string) => void;
  /** Value treated as neutral / unfiltered in single-select mode (default `'all'`). */
  allValue?: string;
  /** Multi-select mode. */
  multiple?: boolean;
  values?: string[];
  onChangeValues?: (values: string[]) => void;
  /** Optional small uppercase header inside the popover. */
  panelTitle?: string;
  /** Label for the clear button inside the popover header (e.g. `Alle` / `Clear`). */
  clearLabel?: string;
  /** Horizontal alignment of the popover relative to the trigger button. */
  align?: 'left' | 'right';
  /** Vertical direction the popover opens (use `'top'` for bottom-anchored bars). */
  placement?: 'bottom' | 'top';
  /** `'toolbar'` matches bordered card toolbars; `'pill'` matches floating glass pills. */
  variant?: 'toolbar' | 'pill';
  /** In single-select mode, show the active option label on the button (default `true`). */
  showSelectedLabel?: boolean;
  /** Optional number formatter for counts. */
  formatCount?: (n: number) => string;
  className?: string;
  panelClassName?: string;
}

export const FilterDropdown: React.FC<FilterDropdownProps> = ({
  label,
  ariaLabel,
  icon,
  options,
  value = 'all',
  onChange,
  allValue = 'all',
  multiple = false,
  values = [],
  onChangeValues,
  panelTitle,
  clearLabel = 'Alle',
  align = 'left',
  placement = 'bottom',
  variant = 'toolbar',
  showSelectedLabel = true,
  formatCount,
  className = '',
  panelClassName = '',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selectedOption = !multiple ? options.find((o) => o.value === value) : undefined;
  const isActive = multiple ? values.length > 0 : value !== allValue && value !== '';

  const buttonText = multiple
    ? values.length === 1
      ? options.find((o) => o.value === values[0])?.label ?? label
      : label
    : showSelectedLabel && selectedOption
    ? selectedOption.label
    : label;

  const buttonDotColor = multiple
    ? values.length === 1
      ? options.find((o) => o.value === values[0])?.dotColor
      : undefined
    : selectedOption?.dotColor;

  const handleSelect = (optValue: string) => {
    if (multiple) {
      if (!onChangeValues) return;
      const next = values.includes(optValue)
        ? values.filter((v) => v !== optValue)
        : [...values, optValue];
      onChangeValues(next);
    } else {
      onChange?.(optValue);
      setOpen(false);
    }
  };

  const handleClear = () => {
    if (multiple) {
      onChangeValues?.([]);
    } else {
      onChange?.(allValue);
      setOpen(false);
    }
  };

  const fmt = (n: number) => (formatCount ? formatCount(n) : String(n));

  const triggerClasses =
    variant === 'pill'
      ? `pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium whitespace-nowrap backdrop-blur-md transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/25 focus-visible:outline-none sm:h-8 sm:text-[12px] ${
          isActive
            ? 'bg-[#1F514C] text-[#FAF9F5] hover:bg-[#19423E]'
            : 'bg-white/95 text-[#2A2722] hover:bg-white'
        }`
      : `inline-flex h-10 w-full items-center justify-between gap-1.5 rounded-xl border px-3 text-[12px] font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/20 focus-visible:outline-none sm:h-9 ${
          isActive
            ? 'border-[#1F514C]/35 bg-[#F1F5F2] text-[#1F514C]'
            : 'border-[#E4DFD5] bg-[#FDFCF9] text-[#1C1A17] hover:border-[#CFC8BA]'
        }`;

  const positionClasses = `${placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} ${
    align === 'right' ? 'right-0' : 'left-0'
  }`;

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel || label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        className={triggerClasses}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {buttonDotColor ? (
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                variant === 'pill' && isActive ? 'ring-1 ring-white/70' : ''
              }`}
              style={{ backgroundColor: buttonDotColor }}
            />
          ) : icon ? (
            <span
              className={`shrink-0 ${
                variant === 'pill' && isActive ? 'text-[#FAF9F5]/85' : 'text-[#7B756A]'
              }`}
              aria-hidden="true"
            >
              {icon}
            </span>
          ) : null}
          <span className="truncate">{buttonText}</span>
          {multiple && values.length > 1 && (
            <span
              className={`inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums ${
                variant === 'pill' && isActive
                  ? 'bg-white/20 text-white'
                  : 'bg-[#1F514C] text-white'
              }`}
            >
              {values.length}
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
            variant === 'pill' && isActive ? 'text-white/80' : 'text-[#8C867B]'
          } ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-multiselectable={multiple || undefined}
          className={`pill-shadow absolute z-40 w-64 max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white py-1.5 ${positionClasses} ${panelClassName}`}
        >
          {(panelTitle || isActive) && (
            <div className="flex items-center justify-between gap-2 border-b border-[#F0ECE3] px-3.5 py-1.5">
              <span className="truncate text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                {panelTitle || label}
              </span>
              {isActive && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="min-h-10 sm:min-h-0 min-w-10 sm:min-w-0 shrink-0 text-[11px] font-medium text-[#1F514C] hover:underline focus-visible:outline-none"
                >
                  {clearLabel}
                </button>
              )}
            </div>
          )}
          <div className="max-h-[min(320px,55vh)] overflow-y-auto py-1">
            {options.map((opt) => {
              const checked = multiple ? values.includes(opt.value) : value === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt.value)}
                  className={`flex min-h-10 sm:min-h-0 w-full items-start gap-2.5 px-3.5 py-2 text-left text-[12px] transition disabled:cursor-not-allowed disabled:opacity-45 ${
                    checked
                      ? 'bg-[#F4F7F6] font-medium text-[#1C1A17]'
                      : 'text-[#4C4840] hover:bg-[#FAF9F5]'
                  }`}
                >
                  {multiple ? (
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                        checked
                          ? 'border-[#1F514C] bg-[#1F514C] text-white'
                          : 'border-[#CFC8BA] bg-white'
                      }`}
                    >
                      {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                  ) : (
                    <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#1F514C]">
                      {checked && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                    </span>
                  )}
                  {opt.dotColor && (
                    <span
                      className="mt-1 h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: opt.dotColor }}
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate leading-snug">{opt.label}</span>
                    {opt.sublabel && (
                      <span className="mt-0.5 block text-[11px] leading-snug font-normal text-[#7B756A]">
                        {opt.sublabel}
                      </span>
                    )}
                  </span>
                  {opt.count !== undefined && (
                    <span className="mt-0.5 shrink-0 text-[11px] font-normal text-[#8C867B] tabular-nums">
                      {fmt(opt.count)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const FilterActiveChip: React.FC<{
  label: string;
  removeLabel: string;
  dotColor?: string;
  onRemove: () => void;
}> = ({ label, removeLabel, dotColor, onRemove }) => (
  <button
    type="button"
    onClick={onRemove}
    aria-label={`${removeLabel}: ${label}`}
    className="inline-flex min-h-10 sm:min-h-0 max-w-[260px] items-center gap-1.5 rounded-full border border-[#E4DFD5] bg-white/90 py-0.5 pr-1.5 pl-2.5 text-[11px] font-medium text-[#4C4840] transition hover:border-[#CFC8BA] hover:text-[#1C1A17] focus-visible:ring-2 focus-visible:ring-[#1F514C]/25 focus-visible:outline-none"
  >
    {dotColor && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />}
    <span className="truncate">{label}</span>
    <X className="h-3 w-3 shrink-0 text-[#8C867B]" aria-hidden="true" />
  </button>
);
