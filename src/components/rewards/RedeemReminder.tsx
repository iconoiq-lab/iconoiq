import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, Copy, Gift } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { isOn } from '@/config/features';
import { useRewards } from '@/hooks/useRewards';
import { useRewardsLive } from '@/hooks/useRewardSettings';
import { showsCartPill } from '@/lib/cartPill';
import {
  GIFT_PRIZES_EVENT,
  forgetGiftPrize,
  readGiftPrizes,
  reminderLines,
  reminderPillText,
  type SavedGiftPrize,
} from '@/lib/redeemReminder';
import { getGiftScratchCard } from '@/services/giftScratchService';
import { cn } from '@/lib/utils';

/** Development only (`?demo`): sample points and a gift, for screenshots. */
const DEMO = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');
const DEMO_GIFT: SavedGiftPrize = { id: 'demo', prizeType: 'coupon', couponCode: 'GIFT100', couponHeadline: '₹100 off', prizeText: '', savedAtMs: 1 };

/** Gift cards are checked once per visit: one the shop has switched off stops being offered. */
let giftsChecked = false;

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success('Code copied', { description: 'Paste it at checkout.' });
  } catch {
    toast.error('Could not copy the code', { description: `Write it down: ${code}` });
  }
}

/**
 * The "you have something to redeem" card at the side of the shopping pages
 * (client ask 2026-12-07): reward points the customer has not used and gift
 * scratch card prizes uncovered on this device. A small pill that opens the
 * details; it stays while there is something to redeem.
 */
export default function RedeemReminder() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { totalItems, isCartOpen } = useCart();
  const rewardsLive = useRewardsLive() && isOn('rewards');
  const { balances, settings } = useRewards(rewardsLive ? user?.uid : null);
  const [gifts, setGifts] = useState<SavedGiftPrize[]>(() => (DEMO ? [DEMO_GIFT] : readGiftPrizes()));
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (DEMO) return;
    const sync = () => setGifts(readGiftPrizes());
    window.addEventListener(GIFT_PRIZES_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(GIFT_PRIZES_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (DEMO || giftsChecked || gifts.length === 0) return;
    giftsChecked = true;
    for (const g of gifts) {
      getGiftScratchCard(g.id)
        .then((card) => {
          if (!card || card.status !== 'active') forgetGiftPrize(g.id);
        })
        .catch(() => {
          /* offline: keep it */
        });
    }
  }, [gifts]);

  const points = DEMO ? 90 : rewardsLive && user ? balances.points.available : 0;
  const lines = useMemo(
    () => reminderLines({ points, pointValue: DEMO ? 2 : settings.pointValue, gifts }),
    [points, settings.pointValue, gifts],
  );

  useEffect(() => setOpen(false), [pathname]);

  if (lines.length === 0 || !showsCartPill(pathname) || isCartOpen) return null;
  const cartPill = totalItems > 0;

  return (
    <div
      className={cn(
        'fixed left-3 z-sticky lg:left-6',
        // On phones the View cart pill sits bottom centre: stay above it.
        cartPill ? 'bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.25rem)] lg:bottom-6' : 'bottom-[max(1rem,env(safe-area-inset-bottom))] lg:bottom-6',
      )}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="sw-pop flex h-11 max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full border border-highlight/50 bg-card py-1 pl-1 pr-3.5 text-foreground shadow-[0_10px_28px_-10px_hsl(var(--primary)/0.55)] outline-none transition-[transform,border-color] duration-press ease-out hover:border-highlight focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.97]"
          >
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
              <Gift className="size-[18px]" />
            </span>
            <span className="truncate text-[13px] font-semibold leading-none">{reminderPillText(lines)}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={10} className="tx-paper w-[min(20rem,calc(100vw-1.5rem))] p-0">
          <p className="border-b border-foreground/10 px-4 py-3 font-heading text-base font-semibold tracking-tight">Waiting for you</p>
          <ul className="divide-y divide-foreground/10">
            {lines.map((l) => (
              <li key={l.key} className="px-4 py-3">
                <p className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{l.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{l.detail}</p>
                {l.code && (
                  <button
                    type="button"
                    onClick={() => void copyCode(l.code!)}
                    className="mt-2 inline-flex items-center gap-2 rounded-control border border-dashed border-primary/50 bg-primary/5 px-3 py-1.5 text-xs font-bold tracking-[0.12em] text-primary outline-none transition-colors duration-hover hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {l.code}
                    <Copy aria-hidden="true" className="size-3.5" />
                    <span className="sr-only">Copy code</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2 border-t border-foreground/10 p-3">
            {lines.some((l) => l.key === 'points') ? (
              <Button variant="outline" size="sm" asChild>
                <Link to="/wallet">My rewards</Link>
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                Later
              </Button>
            )}
            <Button size="sm" asChild>
              <Link to={cartPill ? '/checkout' : '/products'}>
                {cartPill ? 'Checkout' : 'Shop now'} <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
