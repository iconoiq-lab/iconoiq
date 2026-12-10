import { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Flower2, Gift, Landmark, Loader2, Sparkles, Star, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PlayResult } from '@/lib/playWin';
import { BRAND } from '@/config/brand';
import { mediaPreviewUrl } from '@/lib/mediaUrl';
import { createSpin, prefersReducedMotion, type Spin } from './spinMotion';

/** Stand-in symbols while product photos load (or when the shop has none). */
const SYMBOLS: { icon: LucideIcon; name: string; tone: string }[] = [
  { icon: Landmark, name: 'Temple', tone: '#5b2412' },
  { icon: Gift, name: 'Gift', tone: '#a0521d' },
  { icon: Star, name: 'Star', tone: '#c58b2c' },
  { icon: Flower2, name: 'Lotus', tone: '#8a3b52' },
  { icon: Sparkles, name: 'Sparkle', tone: '#b0701e' },
  { icon: Crown, name: 'Crown', tone: '#7a3414' },
];
const K = SYMBOLS.length;
/** Each reel's strip order, so the three reels don't move in step. */
const STRIPS = [
  [0, 1, 2, 3, 4, 5],
  [2, 0, 5, 1, 4, 3],
  [4, 5, 1, 3, 0, 2],
];
const CELL = 76;

/**
 * Symbols to land on. A win: three of the won product (symbol `winAt`). A
 * loss: three different symbols, never two alike, so nobody thinks a pair won
 * something (client ask 2026-12-10).
 */
function landing(winAt: number): number[] {
  if (winAt >= 0) return [winAt, winAt, winAt];
  const pool = Array.from({ length: K }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 3);
}

function Reel({ index, registerSpin, pictures }: { index: number; registerSpin: (i: number, s: Spin) => void; pictures: (string | undefined)[] }) {
  const strip = useRef<HTMLDivElement>(null);
  const order = STRIPS[index];
  const spin = useMemo(
    () =>
      createSpin((pos) => {
        const off = ((pos % K) + K) % K;
        if (strip.current) strip.current.style.transform = `translate3d(0, ${(-(off + 1) * CELL + CELL * 0.4).toFixed(1)}px, 0)`;
      }),
    [],
  );
  useEffect(() => {
    registerSpin(index, spin);
    spin.jump(index);
    return () => spin.cancel();
  }, [index, registerSpin, spin]);
  // One symbol above plus two copies, so the window never shows a gap while wrapping.
  const cells = [order[K - 1], ...order, ...order];
  return (
    <div
      className="relative overflow-hidden rounded-xl bg-[#fbf1dc] shadow-[inset_0_6px_10px_rgba(43,21,11,0.35),inset_0_-6px_10px_rgba(43,21,11,0.35)]"
      style={{ height: CELL * 1.8, clipPath: 'inset(0 round 0.75rem)' }}
    >
      <div ref={strip} className="will-change-transform">
        {cells.map((s, k) => {
          const S = SYMBOLS[s];
          const pic = pictures[s];
          return (
            <div key={k} className="flex items-center justify-center" style={{ height: CELL }}>
              {pic ? (
                <img
                  src={pic}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  loading="eager"
                  decoding="async"
                  className="size-14 rounded-lg bg-white object-cover shadow-sm ring-1 ring-[#c58b2c]/40"
                />
              ) : (
                <S.icon aria-hidden="true" className="size-10" style={{ color: S.tone }} strokeWidth={1.8} />
              )}
            </div>
          );
        })}
      </div>
      {/* Win line */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#c58b2c]/60" />
    </div>
  );
}

export interface SlotMachineProps {
  onPlay: () => Promise<PlayResult | null>;
  onFinished: (r: PlayResult) => void;
  disabled?: boolean;
  /** Product photos for the reels (up to six are used); icons fill any gap. */
  pictures?: string[];
}

export function SlotMachine({ onPlay, onFinished, disabled, pictures = [] }: SlotMachineProps) {
  const [pics, setPics] = useState<(string | undefined)[]>(() => SYMBOLS.map((_, i) => pictures[i]));
  useEffect(() => setPics(SYMBOLS.map((_, i) => pictures[i])), [pictures]);
  const hint = 'Three of the same product wins it';
  const spins = useRef<Spin[]>([]);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string>(hint);
  const register = useMemo(() => (i: number, s: Spin) => void (spins.current[i] = s), []);

  const go = async () => {
    if (busy || disabled) return;
    setBusy(true);
    setShown('Rolling…');
    const reduced = prefersReducedMotion();
    if (!reduced) spins.current.forEach((s, i) => s.start(14 + i * 2));
    const r = await onPlay();
    // A win lands on the won product's photo: swap it onto a reel symbol while the reels are blurred.
    let winAt = -1;
    if (r?.won) {
      const img = r.productImage ? mediaPreviewUrl(r.productImage) || r.productImage : '';
      winAt = img ? Math.max(0, pics.indexOf(img)) : 0;
      if (img && pics[winAt] !== img) setPics((prev) => prev.map((p, i) => (i === winAt ? img : p)));
    }
    const land = landing(winAt);
    let left = spins.current.length;
    const done = () => {
      left -= 1;
      if (left > 0) return;
      setBusy(false);
      if (r) {
        setShown(r.won ? 'Three in a row!' : 'Not this time');
        onFinished(r);
      } else setShown(hint);
    };
    spins.current.forEach((s, i) => {
      const at = STRIPS[i].indexOf(land[i]);
      if (reduced) {
        s.jump(at);
        done();
        return;
      }
      window.setTimeout(
        () =>
          s.stopAt((p, v) => {
            const min = Math.ceil(p + Math.max(K * 1.5, v * 0.6));
            return min + ((((at - min) % K) + K) % K);
          }, done),
        r ? i * 380 : 0,
      );
    });
  };

  return (
    <div className="flex flex-col items-center">
      <div className="w-full max-w-[22rem] rounded-[1.75rem] bg-gradient-to-b from-[#7a3414] to-[#3a1708] p-4 shadow-panel ring-2 ring-[#e3ad4f]/70">
        <img src="/white_logo.webp" alt={BRAND.name} width={900} height={302} className="mx-auto mb-1 h-auto w-40" draggable={false} />
        <p className="mb-3 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-[#f3c76d]">Lucky Slots · win a product</p>
        <div role="img" aria-label="Slot machine with three reels of products" className="grid grid-cols-3 gap-2 rounded-2xl bg-[#2b150b] p-2.5 ring-1 ring-[#e3ad4f]/40">
          {[0, 1, 2].map((i) => (
            <Reel key={i} index={i} registerSpin={register} pictures={pics} />
          ))}
        </div>
        <p role="status" className="mt-3 text-center text-xs font-semibold uppercase tracking-[0.16em] text-[#f7e8c9]/85">
          {shown}
        </p>
      </div>
      <Button size="lg" className="mt-6 w-full max-w-xs rounded-full" onClick={() => void go()} disabled={busy || disabled}>
        {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
        {busy ? 'Rolling…' : 'Pull the lever'}
      </Button>
    </div>
  );
}
