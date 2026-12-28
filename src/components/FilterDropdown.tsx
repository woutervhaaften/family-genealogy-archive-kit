import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    const scroll = scrollRef.current;
    if (!open || !trigger || !panel || !scroll) return;

    let frame = 0;
    const position = () => {
      frame = 0;
      const rect = trigger.getBoundingClientRect();
      if (!rect.width && !rect.height) {
        setOpen(false); // The desktop toolbar was hidden at the mobile breakpoint.
        return;
      }
      const padding = 12;
      const gap = 8;
      const { innerWidth, innerHeight } = window;
      const bounds = panel.getBoundingClientRect();
      const panelW = Math.min(bounds.width, innerWidth - 2 * padding);
      const left = align === 'right' ? rect.right - panelW : rect.left;
      // Measure unconstrained content even after a previous scroll shortened the list.
      const chrome = bounds.height - scroll.getBoundingClientRect().height;
      const measuredHeight = chrome + scroll.scrollHeight;
      const threshold = Math.min(measuredHeight, 260);
      const above = rect.top - gap - padding;
      const below = innerHeight - rect.bottom - gap - padding;
      const up = placement === 'top'
        ? !(above < threshold && below > above)
        : below < threshold && above > below;
      const available = Math.max(0, Math.min(up ? above : below, innerHeight - 2 * padding));
      panel.style.left = `${Math.max(padding, Math.min(left, innerWidth - panelW - padding))}px`;
      panel.style.top = `${up ? padding + available : innerHeight - padding - available}px`;
      panel.style.transform = up ? 'translateY(-100%)' : 'none';
      panel.style.maxHeight = `${available}px`;
      scroll.style.maxHeight = `${Math.max(0, Math.min(320, available - chrome))}px`;
    };
    const schedule = (event: Event) => {
      if (event.target !== scroll && !frame) frame = requestAnimationFrame(position);
    };
    position();
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [open, align, placement, panelClassName, options, panelTitle, values.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!containerRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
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

  const defaultWidth = /(?:^|\s)w-/.test(panelClassName) ? '' : 'w-[256px]';

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (open && (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey))) {
            e.preventDefault();
            panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
          }
        }}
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

      {open && createPortal(
        <div
          ref={panelRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel || label}
          aria-multiselectable={multiple || undefined}
          className={`pill-shadow fixed z-[9999] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white py-1.5 ${defaultWidth} ${panelClassName}`}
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
          <div ref={scrollRef} className="overflow-y-auto overscroll-contain py-1">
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
        </div>,
        document.body,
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

export const MobileFilterSearch: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  isDutch: boolean;
}> = ({ value, onChange, placeholder, isDutch }) => (
  <div className="relative h-10 min-w-0 flex-1">
    <Search aria-hidden="true" className="pointer-events-none absolute top-3 left-2.5 h-4 w-4 text-[#8C867B]" />
    <input
      type="text"
      inputMode="search"
      aria-label={placeholder}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`h-10 w-full min-w-0 rounded-xl bg-transparent pl-8 text-[16px] text-[#1C1A17] placeholder:text-[12px] placeholder:text-[#7B756A] focus:ring-2 focus:ring-[#1F514C]/20 focus:outline-none ${value ? 'pr-10' : 'pr-1'}`}
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label={isDutch ? 'Wis zoekopdracht' : 'Clear search'}
        className="absolute top-0 right-0 grid h-10 w-10 place-items-center rounded-full text-[#7B756A]"
      >
        <X className="h-4 w-4" />
      </button>
    )}
  </div>
);

export const MobileFilterTrigger: React.FC<{
  activeCount: number;
  onClick: () => void;
  label?: string;
}> = ({ activeCount, onClick, label = 'Filters' }) => (
  <button
    type="button"
    aria-haspopup="dialog"
    onClick={onClick}
    className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium whitespace-nowrap transition ${
      activeCount > 0
        ? 'border-[#1F514C]/35 bg-[#1F514C] text-[#FAF9F5]'
        : 'border-[#E4DFD5] bg-[#FDFCF9] text-[#1C1A17]'
    }`}
  >
    <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
    {label}
    {activeCount > 0 && (
      <span className="min-w-5 rounded-full bg-white/20 px-1 text-[11px] leading-5 tabular-nums">{activeCount}</span>
    )}
  </button>
);

export const MobileActiveChipsBar: React.FC<{
  children: React.ReactNode;
  onReset?: () => void;
  resetLabel?: string;
}> = ({ children, onReset, resetLabel = 'Reset' }) => (
  <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5 md:hidden [&>button]:min-h-10 [&>button]:shrink-0">
    {children}
    {onReset && (
      <button type="button" className="px-2.5 text-[11px] font-medium text-[#1F514C] hover:underline" onClick={onReset}>
        {resetLabel}
      </button>
    )}
  </div>
);

export type MobileFilterSheetSection = {
  label: string;
  options: FilterDropdownOption[];
} & (
  | { type: 'segmented' | 'single'; value: string; onChange: (value: string) => void }
  | { type: 'multiple'; values: string[]; onChangeValues: (values: string[]) => void }
);

const SheetSection: React.FC<{ section: MobileFilterSheetSection; locale: string }> = ({ section, locale }) => {
  const segmented = section.type === 'segmented';
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-[12px] font-semibold text-[#4C4840]">{section.label}</legend>
      <div className={segmented ? 'flex rounded-xl bg-[#EFECE4] p-1' : 'flex flex-wrap gap-2'}>
        {section.options.map(({ value, label, count, dotColor, disabled, sublabel }) => {
          const checked = section.type === 'multiple' ? section.values.includes(value) : section.value === value;
          const select = () => {
            if (section.type === 'multiple') {
              section.onChangeValues(checked ? section.values.filter((v) => v !== value) : [...section.values, value]);
            } else {
              section.onChange(value);
            }
          };
          return (
            <button
              key={value}
              type="button"
              aria-pressed={checked}
              onClick={select}
              disabled={disabled}
              className={`inline-flex min-h-10 min-w-0 items-center justify-center py-1 text-[12px] font-medium transition disabled:opacity-45 ${
                segmented ? 'flex-1 flex-col rounded-lg px-0.5' : 'gap-1.5 rounded-2xl px-3 ring-1 ring-inset'
              } ${checked ? 'bg-[#1F514C] text-[#FAF9F5] ring-[#1F514C]' : 'text-[#4C4840] ring-[#E4DFD5]'} ${!segmented && !checked ? 'bg-white' : ''}`}
            >
              {section.type === 'multiple' && (
                <span className="grid h-4 w-4 shrink-0 place-items-center rounded border border-current/50">
                  {checked && <Check aria-hidden="true" className="h-3 w-3" />}
                </span>
              )}
              {dotColor && <span className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/60" style={{ backgroundColor: dotColor }} />}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {label}
                {sublabel && <span className="block text-[11px] font-normal opacity-80">{sublabel}</span>}
              </span>
              {count !== undefined && (
                <span className="text-[11px] font-normal tabular-nums opacity-80">
                  {count.toLocaleString(locale)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
};

export const MobileFilterSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  sections: MobileFilterSheetSection[];
  activeCount: number;
  hasActiveFilters: boolean;
  onReset: () => void;
  resetLabel?: string;
  resultCount: number;
  resultNoun: string;
  isDutch: boolean;
}> = ({ open, onClose, sections, activeCount, hasActiveFilters, onReset, resetLabel = 'Reset', resultCount, resultNoun, isDutch }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const root = document.getElementById('root');
    const wasInert = root?.inert;
    document.body.style.overflow = 'hidden';
    if (root) root.inert = true;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      if (root) root.inert = !!wasInert;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia('(min-width: 768px)');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    desktop.addEventListener('change', onClose);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      desktop.removeEventListener('change', onClose);
    };
  }, [open, onClose]);

  if (!open) return null;
  const locale = isDutch ? 'nl-NL' : 'en-GB';
  return createPortal(
    <div
      className="fixed inset-0 z-[9998] flex items-end overscroll-contain bg-[#1C1A17]/40 backdrop-blur-[2px]"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label="Filters" className="mobile-sheet-enter flex max-h-[85dvh] w-full flex-col rounded-t-3xl border-t border-[#E6E2D8] bg-[#FAF9F5] shadow-[0_-12px_40px_rgba(28,25,20,0.18)]">
        <div aria-hidden="true" className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[#D9D4C8]" />
        <header className="flex shrink-0 items-center gap-2 border-b border-[#E6E2D8] py-1.5 pr-2 pl-4">
          <h2 className="text-[16px] font-semibold text-[#1C1A17]">Filters</h2>
          {activeCount > 0 && <span className="rounded-full bg-[#1F514C] px-2 text-[11px] leading-5 text-white tabular-nums">{activeCount}</span>}
          <button ref={closeRef} type="button" aria-label={isDutch ? 'Sluiten' : 'Close'} onClick={onClose} className="ml-auto grid h-10 w-10 place-items-center rounded-full text-[#4C4840] hover:bg-[#EFECE4]">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-3">
          {sections.map((section) => <SheetSection key={section.label} section={section} locale={locale} />)}
        </div>
        <footer className="sticky bottom-0 flex shrink-0 items-center gap-2.5 border-t border-[#E6E2D8] bg-white/95 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {hasActiveFilters && (
            <button type="button" onClick={onReset} className="h-11 rounded-full border border-[#E4DFD5] px-4 text-[13px] font-medium text-[#4C4840]">
              {resetLabel}
            </button>
          )}
          <button type="button" onClick={onClose} aria-live="polite" className="h-11 flex-1 rounded-full bg-[#1F514C] text-[13px] font-medium text-[#FAF9F5]">
            {isDutch ? 'Toon' : 'Show'} {resultCount.toLocaleString(locale)} {resultNoun}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
};

/** Observe the actual scrolling view, not the window outside its overflow clip. */
export function useLoadMoreSentinel(hasMore: boolean, onLoadMore: () => void) {
  const latest = useRef(onLoadMore);
  useLayoutEffect(() => { latest.current = onLoadMore; }, [onLoadMore]);
  return React.useCallback((node: HTMLDivElement | null) => {
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    let root = node.parentElement;
    while (root && !/^(auto|scroll)$/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) latest.current();
    }, { root, rootMargin: '400px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore]);
}
