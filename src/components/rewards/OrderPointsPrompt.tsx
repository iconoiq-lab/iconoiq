import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { ScratchFoil } from '@/components/scratch/ScratchFoil';
import { PrizeFaceShell, ScratchCardFrame } from '@/components/scratch/ScratchCardFrame';
import { isOn } from '@/config/features';
import { formatINR, formatNumber } from '@/lib/format';
import { DEFAULT_REWARD_SETTINGS, earnBase, pointsForBase, type RewardSettings } from '@/lib/rewards';
import { subscribeRewardSettings } from '@/services/rewardsService';
import { subscribeToOrder, type Order } from '@/services/orderService';

const DESKTOP = '(min-width: 1024px)';
const seenKey = (orderId: string) => `orderPointsCard:${orderId}`;
/** Checkout's full-screen "Order confirmed" moment runs 2.8 s; the card waits for it to finish. */
const AFTER_CELEBRATION_MS = 3400;

/**
 * The points a paid order earns, worked out the way the server does
 * (api/create-order.ts earnBase, api/notify-order.ts on delivery): after the
 * coupon, points and cashback, without delivery and inclusive GST. The tier
 * multiplier is left at 1, so the card never promises more than the order gets.
 */
export function orderEarnPoints(order: Order | null, settings: RewardSettings): number {
  if (!order || order.paymentStatus !== 'paid' || order.pricing === 'dealer') return 0;
  const gstRate = Number(order.gstRate) || 0;
  const base = earnBase({
    subtotal: Number(order.subtotal) || 0,
    couponDiscount: Number(order.couponDiscount) || 0,
    pointsValue: Number(order.pointsValue) || 0,
    cashback: Number(order.cashbackUsed) || 0,
    gstEnabled: gstRate > 0,
    gstInclusive: order.gstInclusive === true,
    gstRate,
  });
  return pointsForBase(Math.min(base, Number(order.total) || base), settings, 1);
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches);
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP);
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return desktop;
}

function PointsCard({ points, value, onRevealed }: { points: number; value: number; onRevealed: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const reveal = () => {
    if (revealed) return;
    setRevealed(true);
    onRevealed();
  };
  return (
    <div>
      <ScratchCardFrame
        topRight="Your reward"
        ariaLabel={revealed ? `You earned ${points} points` : 'Scratch card, not revealed yet'}
        footer={<span>{revealed ? 'Saved to your Rewards' : 'Scratch the silver foil'}</span>}
      >
        <PrizeFaceShell revealed={revealed} sheen={revealed}>
          <p className="relative text-[10px] font-bold uppercase tracking-[0.24em] text-highlight">You earned</p>
          <p className="relative mt-1.5 font-heading text-[clamp(2.5rem,12vw,3.5rem)] font-bold leading-none tracking-tight text-primary tabular-nums">
            +{formatNumber(points)}
          </p>
          <p className="relative mt-2 text-[11px] font-bold uppercase tracking-[0.2em] text-foreground">
            {points === 1 ? 'point' : 'points'} · worth {formatINR(value)}
          </p>
        </PrizeFaceShell>
        <ScratchFoil resetKey={0} fading={revealed} onFirstStroke={() => {}} onCleared={reveal} />
      </ScratchCardFrame>
      <div role="status" className="mt-4 min-h-[3rem]">
        {revealed ? (
          <p className="sw-pop text-center text-sm leading-relaxed text-foreground">
            <span className="font-semibold">{formatNumber(points)} points</span>{' '}
            <span className="text-muted-foreground">
              go into your Rewards by themselves when this order is delivered. Use them at checkout on your next order.
            </span>
          </p>
        ) : (
          <p className="text-center text-xs leading-relaxed text-muted-foreground">
            Scratch the foil with your finger to see your points.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * After a paid order, a scratch card pops up once with the points this order
 * earns (the client's ask: pay, scratch, see the points). Points are added to
 * the Rewards ledger by the server when the order is delivered.
 */
export function OrderPointsPrompt({ orderId }: { orderId: string | null }) {
  const desktop = useIsDesktop();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [settings, setSettings] = useState<RewardSettings>(DEFAULT_REWARD_SETTINGS);
  const [open, setOpen] = useState(false);
  const offered = useRef(false);
  const mountedAt = useRef(Date.now());
  const on = isOn('rewards');

  useEffect(() => (on ? subscribeRewardSettings(setSettings) : undefined), [on]);
  useEffect(() => {
    if (!on || !orderId) return;
    return subscribeToOrder(orderId, setOrder, () => setOrder(null));
  }, [on, orderId]);

  const points = on ? orderEarnPoints(order, settings) : 0;

  useEffect(() => {
    if (!orderId || points <= 0 || offered.current) return;
    let seen = false;
    try {
      seen = localStorage.getItem(seenKey(orderId)) === '1';
    } catch {
      /* private mode: offer it anyway */
    }
    if (seen) return;
    offered.current = true;
    const wait = Math.max(900, AFTER_CELEBRATION_MS - (Date.now() - mountedAt.current));
    const t = window.setTimeout(() => setOpen(true), wait);
    return () => window.clearTimeout(t);
  }, [orderId, points]);

  if (!orderId || points <= 0) return null;

  const markSeen = () => {
    try {
      localStorage.setItem(seenKey(orderId), '1');
    } catch {
      /* ignore */
    }
  };
  const close = (next: boolean) => {
    if (!next) markSeen();
    setOpen(next);
  };
  const focusTitle = (e: Event) => {
    e.preventDefault();
    titleRef.current?.focus();
  };

  const title = (
    <span className="inline-flex items-center gap-2">
      <Sparkles className="size-5 text-primary" aria-hidden="true" />
      Thank you! Scratch your card
    </span>
  );
  const description = 'Your order earned reward points. Scratch to see how many.';
  const body = (
    <>
      <PointsCard points={points} value={points * settings.pointValue} onRevealed={markSeen} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button variant="outline" asChild>
          <Link to="/wallet" onClick={() => close(false)}>
            My rewards
          </Link>
        </Button>
        <Button onClick={() => close(false)}>Done</Button>
      </div>
    </>
  );

  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="max-w-[400px] p-6" onOpenAutoFocus={focusTitle}>
          <DialogTitle ref={titleRef} tabIndex={-1} className="font-heading text-xl font-semibold tracking-tight outline-none">
            {title}
          </DialogTitle>
          <DialogDescription className="-mt-1 mb-1">{description}</DialogDescription>
          {body}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent side="bottom" className="tx-paper max-h-[92dvh] overflow-y-auto px-5 pt-3" onOpenAutoFocus={focusTitle}>
        <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-foreground/15" />
        <SheetTitle ref={titleRef} tabIndex={-1} className="font-heading text-xl font-semibold tracking-tight outline-none">
          {title}
        </SheetTitle>
        <SheetDescription className="mb-4 mt-0.5">{description}</SheetDescription>
        {body}
      </SheetContent>
    </Sheet>
  );
}
