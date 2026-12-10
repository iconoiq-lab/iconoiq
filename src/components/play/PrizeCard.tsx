import { mediaPreviewUrl } from '@/lib/mediaUrl';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Gift, RotateCw, ShoppingBag, Sparkles, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import type { PlayResult } from '@/lib/playWin';
import { rememberCouponCode } from '@/services/couponService';
import { GiftClaimDialog } from '@/components/play/GiftClaimDialog';

/** Where a won gift stands, in the customer's words. */
export const GIFT_STEP: Record<string, string> = {
  unclaimed: 'Claim it: tell us where to send it',
  claimed: 'Claimed. We are checking it',
  approved: 'Approved. Packing your gift',
  shipped: 'Sent to your address',
  rejected: 'Could not be sent',
};

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success('Code copied', { description: 'Paste it at checkout.' });
  } catch {
    toast.error('Could not copy the code', { description: `Write it down: ${code}` });
  }
}

const CONFETTI = ['#e3ad4f', '#5b2412', '#f7e8c9', '#a0521d', '#c58b2c', '#8a3b52'];

/** Paper confetti, CSS only; hidden for reduced motion. */
function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: Math.random() * 100,
        dx: `${(Math.random() - 0.5) * 30}vw`,
        rot: `${360 + Math.random() * 540}deg`,
        dur: `${2.2 + Math.random() * 1.4}s`,
        delay: `${Math.random() * 0.5}s`,
        color: CONFETTI[i % CONFETTI.length],
        w: 6 + Math.random() * 5,
        round: i % 3 === 0,
      })),
    [],
  );
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {bits.map((b, i) => (
        <span
          key={i}
          className="pw-confetti absolute top-0 block"
          style={
            {
              left: `${b.left}%`,
              width: b.w,
              height: b.round ? b.w : b.w * 1.6,
              background: b.color,
              borderRadius: b.round ? '9999px' : '2px',
              '--pw-dx': b.dx,
              '--pw-rot': b.rot,
              '--pw-dur': b.dur,
              '--pw-delay': b.delay,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

export interface PrizeCardProps {
  result: PlayResult;
  /** Show the celebration (only right after playing, not when looking back). */
  celebrate?: boolean;
  /** Chances left on other orders: shows "Play again". */
  onPlayAgain?: () => void;
}

/** The offer card after a game, like a voucher: title, terms, the code with Copy, and Shop now. */
export function PrizeCard({ result, celebrate, onPlayAgain }: PrizeCardProps) {
  const navigate = useNavigate();
  const points = result.won && result.prizeType === 'points';
  const gift = result.won && result.prizeType === 'gift';
  const [claimOpen, setClaimOpen] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const giftStatus = claimed ? 'claimed' : result.giftStatus || 'unclaimed';
  const expired = result.won && !points && result.expiresAtMs > 0 && result.expiresAtMs < Date.now() && !(gift && giftStatus !== 'unclaimed');

  const shop = () => {
    rememberCouponCode(result.couponCode);
    void navigator.clipboard?.writeText(result.couponCode).catch(() => {});
    toast.success(`${result.couponCode} will be applied at checkout`);
    navigate('/products');
  };

  return (
    <div className="sw-pop mx-auto w-full max-w-[24rem]">
      {celebrate && result.won && <Confetti />}
      {result.won ? (
        <div className="relative overflow-hidden rounded-panel bg-card shadow-panel ring-1 ring-highlight-soft/40">
          <div className="tx-slate tx-contour relative px-6 pb-7 pt-6 text-center text-charcoal-foreground">
            {result.productImage ? (
              <img
                src={mediaPreviewUrl(result.productImage) || result.productImage}
                alt={result.label}
                className="mx-auto size-28 rounded-card bg-white object-cover shadow-panel ring-2 ring-highlight-soft/60"
              />
            ) : (
              <Sparkles aria-hidden="true" className="mx-auto size-6 text-highlight-soft" />
            )}
            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.22em] text-highlight-soft">Congratulations! You won</p>
            <p className="mt-2 font-heading text-4xl leading-tight">{result.label}</p>
            <p className="mt-2 text-sm text-charcoal-foreground/80">{points ? 'added to your Rewards wallet' : gift ? 'delivered free to your home' : 'on your next order'}</p>
          </div>
          {/* Ticket notch */}
          <div aria-hidden="true" className="relative h-0">
            <span className="absolute -left-3 -top-3 size-6 rounded-full bg-background" />
            <span className="absolute -right-3 -top-3 size-6 rounded-full bg-background" />
            <span className="absolute inset-x-6 top-0 border-t-2 border-dashed border-border" />
          </div>
          <div className="space-y-4 px-6 pb-6 pt-6">
            <p className="text-center text-sm leading-relaxed text-muted-foreground">{result.terms}</p>
            {points ? (
              <Button size="lg" className="w-full rounded-full" onClick={() => navigate('/wallet')}>
                <Wallet aria-hidden="true" /> View my rewards
              </Button>
            ) : gift ? (
              <>
                {giftStatus === 'unclaimed' && !expired ? (
                  <Button size="lg" className="w-full rounded-full" onClick={() => setClaimOpen(true)}>
                    <Gift aria-hidden="true" /> Claim my gift
                  </Button>
                ) : (
                  <p role="status" className="rounded-card bg-highlight-soft/20 px-4 py-3 text-center text-sm font-medium text-foreground">
                    {expired ? 'The time to claim this gift has ended.' : GIFT_STEP[giftStatus]}
                  </p>
                )}
                <GiftClaimDialog
                  playId={result.orderId}
                  label={result.label}
                  open={claimOpen}
                  onOpenChange={setClaimOpen}
                  onClaimed={() => setClaimed(true)}
                />
              </>
            ) : (
            <>
            <div className="flex items-center justify-between gap-3 rounded-card border border-dashed border-primary/40 bg-highlight-soft/15 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Your code</p>
                <p className="truncate font-mono text-lg font-bold tracking-[0.12em] text-foreground">{result.couponCode}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => void copyCode(result.couponCode)}>
                <Copy aria-hidden="true" /> Copy
              </Button>
            </div>
            {result.expiresAtMs > 0 && (
              <p className="text-center text-xs text-muted-foreground">
                {expired ? 'Expired on ' : 'Use before '}
                {formatDate(result.expiresAtMs)} · only on your account
              </p>
            )}
            {!expired && (
              <Button size="lg" className="w-full rounded-full" onClick={shop}>
                <ShoppingBag aria-hidden="true" /> Shop now and save
              </Button>
            )}
            </>
            )}
            {onPlayAgain && (
              <Button size="lg" variant="outline" className="w-full rounded-full" onClick={onPlayAgain}>
                <RotateCw aria-hidden="true" /> Play again
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="tx-sheet rounded-panel px-6 py-8 text-center shadow-panel ring-1 ring-border">
          <p className="font-heading text-3xl text-primary">So close!</p>
          <p className="mx-auto mt-2 max-w-[18rem] text-sm leading-relaxed text-muted-foreground">
            No prize this time. Come back tomorrow for more free games, and every paid order gives you a bonus game.
          </p>
          <div className="mt-6 space-y-3">
            {onPlayAgain && (
              <Button size="lg" className="w-full rounded-full" onClick={onPlayAgain}>
                <RotateCw aria-hidden="true" /> Play again
              </Button>
            )}
            <Button size="lg" variant={onPlayAgain ? 'outline' : 'default'} className="w-full rounded-full" onClick={() => navigate('/products')}>
              <ShoppingBag aria-hidden="true" /> Keep shopping
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
