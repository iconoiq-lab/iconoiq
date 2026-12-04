import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BRAND } from '@/config/brand';
import { brandMonogram } from '@/lib/brandMonogram';
import { wheelStopIndex, type PlayResult } from '@/lib/playWin';
import { createSpin, prefersReducedMotion } from './spinMotion';

/** Fixed "painted wheel" colours: the wheel is an object, so it looks the same in light and dark. */
const FILLS = ['#5b2412', '#e3ad4f', '#83401b', '#f7e8c9'];
const INKS = ['#fbefd6', '#3a1708', '#fbefd6', '#3a1708'];
const NO_WIN_FILL = '#2b150b';
const NO_WIN_INK = '#e9c98a';

const R = 94;
const point = (deg: number, r: number) => {
  const t = (deg * Math.PI) / 180;
  return `${(r * Math.sin(t)).toFixed(2)} ${(-r * Math.cos(t)).toFixed(2)}`;
};

/** Long labels go on two lines ("FREE GIFT WRAP" -> "FREE GIFT" / "WRAP"). */
function lines(label: string): string[] {
  const words = label.toUpperCase().split(/\s+/).filter(Boolean);
  if (label.length <= 9 || words.length < 2) return [label.toUpperCase()];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

export interface SpinWheelProps {
  segments: { label: string; prizeIndex: number }[];
  /** Asks the server; null when it failed (the wheel then slows to a stop and can be spun again). */
  onPlay: () => Promise<PlayResult | null>;
  onFinished: (r: PlayResult) => void;
  disabled?: boolean;
}

export function SpinWheel({ segments, onPlay, onFinished, disabled }: SpinWheelProps) {
  const wheel = useRef<SVGGElement>(null);
  const [busy, setBusy] = useState(false);
  const n = Math.max(1, segments.length);
  const a = 360 / n;
  const spin = useMemo(
    () => createSpin((deg) => wheel.current?.setAttribute('transform', `rotate(${deg % 360})`)),
    [],
  );
  useEffect(() => () => spin.cancel(), [spin]);
  const mono = useMemo(() => brandMonogram(BRAND.name), []);

  const go = async () => {
    if (busy || disabled) return;
    setBusy(true);
    const reduced = prefersReducedMotion();
    if (!reduced) spin.start(540);
    const r = await onPlay();
    if (!r) {
      spin.stopAt((p) => p + 120, () => setBusy(false));
      if (reduced) setBusy(false);
      return;
    }
    const i = wheelStopIndex(segments, r.won ? r.prizeIndex : -1, Math.floor(Math.random() * 97));
    // Centre of slice i under the pointer, nudged a little so it doesn't always stop dead centre.
    const base = 360 - (i * a + a / 2) + (Math.random() - 0.5) * a * 0.5;
    const finish = () => {
      setBusy(false);
      onFinished(r);
    };
    if (reduced) {
      spin.jump(base);
      finish();
      return;
    }
    spin.stopAt((p, v) => {
      const min = p + Math.max(540, v * 1.6);
      return min + ((((base - min) % 360) + 360) % 360);
    }, finish);
  };

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[22rem]">
        {/* Pointer */}
        <svg aria-hidden="true" viewBox="0 0 40 44" className="absolute left-1/2 top-0 z-10 w-10 -translate-x-1/2 -translate-y-1 drop-shadow-md">
          <path d="M20 42 4 8a16 16 0 1 1 32 0Z" fill="#f7e8c9" stroke="#5b2412" strokeWidth="3" />
          <circle cx="20" cy="15" r="5" fill="#e3ad4f" />
        </svg>
        <svg viewBox="-100 -100 200 200" role="img" aria-label={`Prize wheel: ${segments.map((s) => s.label).join(', ')}`} className="block w-full">
          <defs>
            <radialGradient id="pw-rim" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stopColor="#f3c76d" />
              <stop offset="100%" stopColor="#8a5a17" />
            </radialGradient>
          </defs>
          <circle r="99" fill="url(#pw-rim)" />
          <g ref={wheel}>
            {segments.map((s, i) => {
              const s0 = i * a;
              const s1 = s0 + a;
              const noWin = s.prizeIndex < 0;
              const fill = noWin ? NO_WIN_FILL : FILLS[i % FILLS.length];
              const ink = noWin ? NO_WIN_INK : INKS[i % INKS.length];
              const ls = lines(s.label);
              const size = n > 8 ? 7.5 : ls.some((l) => l.length > 10) ? 8 : 9.5;
              return (
                <g key={i}>
                  <path d={`M0 0 L${point(s0, R)} A${R} ${R} 0 ${a > 180 ? 1 : 0} 1 ${point(s1, R)} Z`} fill={fill} stroke="#c58b2c" strokeWidth="0.8" />
                  <g transform={`rotate(${s0 + a / 2})`}>
                    {ls.map((l, k) => (
                      <text
                        key={k}
                        x="0"
                        y={-60 + (k - (ls.length - 1) / 2) * (size + 2)}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill={ink}
                        fontSize={size}
                        fontWeight={700}
                        style={{ fontFamily: 'var(--font-body)', letterSpacing: '0.04em' }}
                      >
                        {l}
                      </text>
                    ))}
                  </g>
                </g>
              );
            })}
          </g>
          {/* Bulbs on the rim */}
          {Array.from({ length: 16 }, (_, k) => {
            const [x, y] = point(k * 22.5, 96.5).split(' ');
            return <circle key={k} cx={x} cy={y} r="2.1" fill="#fff6dc" className={busy ? (k % 2 ? 'pw-bulb' : 'pw-bulb pw-bulb-alt') : undefined} />;
          })}
          <circle r="19" fill="#2b150b" stroke="#e3ad4f" strokeWidth="2.5" />
          <text textAnchor="middle" dominantBaseline="central" fill="#f3c76d" fontSize="12" fontWeight={700} style={{ fontFamily: 'var(--font-heading)' }}>
            {mono}
          </text>
        </svg>
      </div>
      <Button size="lg" className="mt-6 w-full max-w-xs rounded-full" onClick={() => void go()} disabled={busy || disabled}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
        {busy ? 'Spinning…' : 'Spin the wheel'}
      </Button>
    </div>
  );
}
