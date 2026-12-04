import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Coins, Gift, Ticket } from 'lucide-react';
import { isOn } from '@/config/features';
import { DEFAULT_PLAY_SETTINGS } from '@/lib/playWin';
import { subscribePlaySettings, type PlaySettingsLive } from '@/services/playWinService';

/** Development only (`/?demo=1`): show the band with the default settings, for screenshots. */
const DEMO = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');

/** A small wheel drawn in CSS: the band's picture, turning slowly (still for reduced motion). */
function MiniWheel() {
  return (
    <span aria-hidden="true" className="relative block size-24 shrink-0 sm:size-28">
      <span
        className="absolute inset-0 rounded-full shadow-panel ring-4 ring-highlight-soft/70 motion-safe:animate-[spin_14s_linear_infinite]"
        style={{
          background:
            'conic-gradient(hsl(var(--primary)) 0 45deg, hsl(var(--highlight-soft)) 45deg 90deg, hsl(var(--charcoal)) 90deg 135deg, hsl(var(--highlight-soft)) 135deg 180deg, hsl(var(--primary)) 180deg 225deg, hsl(var(--highlight-soft)) 225deg 270deg, hsl(var(--charcoal)) 270deg 315deg, hsl(var(--highlight-soft)) 315deg 360deg)',
        }}
      />
      <span className="absolute left-1/2 top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-card shadow-sm ring-2 ring-highlight-soft" />
      <span className="absolute -top-1.5 left-1/2 size-0 -translate-x-1/2 border-x-[7px] border-t-[12px] border-x-transparent border-t-card drop-shadow" />
    </span>
  );
}

/**
 * Home page "Play & Win" band (client, 4 Dec 2026: Play & Win as its own block on the home page,
 * so customers come back to play, not only to order). Shown only while the shop has it on.
 */
export default function PlayWinHomeBand() {
  const built = isOn('playWin');
  const [live, setLive] = useState<PlaySettingsLive | null>(DEMO ? { settings: { ...DEFAULT_PLAY_SETTINGS, enabled: true }, enabledAtMs: 1 } : null);
  useEffect(() => (built && !DEMO ? subscribePlaySettings(setLive) : undefined), [built]);
  if (!built || !live?.settings.enabled) return null;

  const perDay = live.settings.freePerDay;
  const perks = [
    { icon: Coins, text: 'Reward points' },
    { icon: Gift, text: 'Gift cards' },
    { icon: Ticket, text: 'Discount codes' },
  ];

  return (
    <section aria-labelledby="pw-home-title" className="container-custom py-6 md:py-10">
      <Link
        to="/play"
        className="sw-pop tx-slate tx-contour group relative flex flex-col items-center gap-5 overflow-hidden rounded-panel px-5 py-6 text-center text-charcoal-foreground shadow-panel ring-1 ring-highlight-soft/40 transition-transform duration-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] sm:flex-row sm:gap-7 sm:px-8 sm:text-left md:py-8"
      >
        <MiniWheel />
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-bold uppercase tracking-[0.24em] text-highlight-soft">
            {perDay > 0 ? `${perDay} free game${perDay === 1 ? '' : 's'} every day` : 'A free game with every order'}
          </span>
          <span id="pw-home-title" className="mt-1.5 block font-heading text-3xl leading-tight md:text-4xl">
            Play &amp; Win
          </span>
          <span className="mt-2 block text-sm leading-relaxed text-charcoal-foreground/80">
            Spin the wheel, pull the slot lever or scratch a card.
          </span>
          <span className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
            {perks.map(({ icon: Icon, text }) => (
              <span key={text} className="inline-flex items-center gap-1.5 rounded-full bg-charcoal-foreground/10 px-3 py-1 text-xs font-medium">
                <Icon aria-hidden="true" className="size-3.5 text-highlight-soft" /> {text}
              </span>
            ))}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-highlight-soft px-5 py-3 text-sm font-bold uppercase tracking-wider text-charcoal transition-transform duration-hover group-hover:translate-x-0.5">
          Play now <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      </Link>
    </section>
  );
}
