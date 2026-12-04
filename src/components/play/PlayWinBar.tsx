import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, RotateCw } from 'lucide-react';
import { isOn } from '@/config/features';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { subscribeToOrder, type Order } from '@/services/orderService';
import { openChances, subscribePlayResults, subscribePlaySettings, type PlaySettingsLive } from '@/services/playWinService';

/**
 * "Spin the wheel to win rewards [Spin]": shown under a paid order (the order
 * success screen and the order page) while that order still has its game.
 * Renders nothing when Play & Win is off, the order gives no chance, or it was played.
 */
export function PlayWinBar({ orderId, className }: { orderId: string | null | undefined; className?: string }) {
  const { user } = useAuth();
  const [live, setLive] = useState<PlaySettingsLive | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [played, setPlayed] = useState<Set<string> | null>(null);
  const on = isOn('playWin');

  useEffect(() => (on ? subscribePlaySettings(setLive) : undefined), [on]);
  useEffect(() => {
    if (!on || !orderId) return;
    return subscribeToOrder(orderId, setOrder, () => setOrder(null));
  }, [on, orderId]);
  useEffect(() => {
    if (!on || !user) return;
    return subscribePlayResults(user.uid, (r) => setPlayed(new Set(r.map((x) => x.orderId))), () => setPlayed(null));
  }, [on, user]);

  if (!on || !live || !order || !played || !orderId) return null;
  if (openChances([order], played, live, Date.now()).length === 0) return null;

  return (
    <Link
      to={`/play?order=${encodeURIComponent(orderId)}`}
      className={cn(
        'sw-pop tx-slate tx-contour group flex items-center gap-3 rounded-card px-4 py-3 text-charcoal-foreground shadow-panel ring-1 ring-highlight-soft/40 transition-transform duration-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]',
        className,
      )}
    >
      <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-highlight-soft text-charcoal">
        <RotateCw aria-hidden="true" className="size-5 motion-safe:animate-[spin_3s_linear_infinite]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-snug">Spin the wheel to win rewards</span>
        <span className="block text-xs text-charcoal-foreground/75">A free game for this order</span>
      </span>
      <span className="flex items-center gap-0.5 rounded-full bg-highlight-soft px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-charcoal">
        Spin <ChevronRight aria-hidden="true" className="size-3.5" />
      </span>
    </Link>
  );
}
