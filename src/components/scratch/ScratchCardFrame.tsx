import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The look every scratch card shares: the dark slate with "Scratch & Win" on
 * top, the 16:10 card window (prize face + foil go inside) and a small footer
 * line. Used by the order cards (ScratchCardStage) and the gift cards sent on
 * WhatsApp (GiftScratchStage).
 */
export function ScratchCardFrame({
  topRight,
  ariaLabel,
  footer,
  children,
}: {
  topRight: ReactNode;
  ariaLabel: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="tx-slate tx-contour relative select-none overflow-hidden rounded-panel p-4 text-charcoal-foreground shadow-panel">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-highlight-soft">Scratch &amp; Win</p>
        <p className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-charcoal-foreground/70 tabular-nums">
          {topRight}
        </p>
      </div>
      <div role="group" aria-label={ariaLabel} className="relative aspect-[16/10] overflow-hidden rounded-card">
        {children}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-charcoal-foreground/70">{footer}</div>
    </div>
  );
}

/** The paper face under the foil, with its glow; `sheen` sweeps a light across after a winning reveal. */
export function PrizeFaceShell({
  revealed,
  sheen,
  children,
}: {
  revealed: boolean;
  sheen: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'tx-sheet absolute inset-0 flex flex-col items-center justify-center overflow-hidden text-center',
        revealed && 'sw-pop',
      )}
    >
      <div aria-hidden="true" className="tx-contour pointer-events-none absolute inset-0 opacity-60" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-card bg-[radial-gradient(ellipse_at_center,hsl(var(--primary)/0.16),transparent_68%)] ring-1 ring-inset ring-highlight-soft/30"
      />
      {children}
      {sheen && (
        <span
          aria-hidden="true"
          className="sw-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent"
        />
      )}
    </div>
  );
}
