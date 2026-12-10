import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, Copy, Dices, Gift, LogIn, PartyPopper, RotateCw, Share2, Sparkles, Ticket, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import EmptyState from '@/components/EmptyState';
import { IconButton } from '@/components/ui/icon-button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { formatDate, formatINR } from '@/lib/format';
import {
  DEFAULT_PLAY_SETTINGS,
  PLAY_GAMES,
  drawPlayPrize,
  freePlayIds,
  playCouponCode,
  playDayKey,
  playPrizeLabel,
  playPrizeTerms,
  playTotalWeight,
  wheelSegments,
  type PlayGame,
  type PlayResult,
} from '@/lib/playWin';
import { subscribeToUserOrders, type Order } from '@/services/orderService';
import { getActiveProducts } from '@/services/productService';
import { mediaPreviewUrl } from '@/lib/mediaUrl';
import {
  freeGamesLeft,
  openChances,
  requestPlay,
  subscribePlayResults,
  subscribePlaySettings,
  type PlaySettingsLive,
} from '@/services/playWinService';
import { SpinWheel } from '@/components/play/SpinWheel';
import { SlotMachine } from '@/components/play/SlotMachine';
import { ScratchGame } from '@/components/play/ScratchGame';
import { GIFT_STEP, PrizeCard } from '@/components/play/PrizeCard';
import { GiftClaimDialog } from '@/components/play/GiftClaimDialog';
import { Button } from '@/components/ui/button';
import { BRAND } from '@/config/brand';

const GAME_NAMES: Record<PlayGame, { label: string; short: string; icon: typeof Dices }> = {
  wheel: { label: 'Spin the wheel', short: 'Wheel', icon: RotateCw },
  slot: { label: 'Slot machine', short: 'Slot', icon: Dices },
  scratch: { label: 'Scratch card', short: 'Scratch', icon: Ticket },
};

/** Development only (`/play?demo=1`): fake chances and a local draw, for screenshots without a signed-in buyer. */
const DEMO = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');
const demoLive: PlaySettingsLive = { settings: { ...DEFAULT_PLAY_SETTINGS, enabled: true }, enabledAtMs: 1 };
const demoOrders = [
  { id: 'demo_1', orderId: 'ICQ-1042', total: 1299, status: 'confirmed', paymentStatus: 'paid', paymentMethod: 'razorpay', createdAt: Date.now() - 3_600_000 },
  { id: 'demo_2', orderId: 'ICQ-1038', total: 649, status: 'delivered', paymentStatus: 'paid', paymentMethod: 'razorpay', createdAt: Date.now() - 86_400_000 },
] as unknown as Order[];

/** Something the customer can play now: one of today's free games, or an order's game. */
interface Chance {
  id: string;
  kind: 'free' | 'order';
  /** Chip text: "Free game · 2 left" or "#ICQ-1042 · ₹1,299". */
  title: string;
  /** Scratch card corner and the result's order number. */
  tag: string;
}

/** Share the games page; the link previews with the Play & Win picture (client ask 2026-12-10). */
async function sharePlay() {
  const url = `${window.location.origin}/play`;
  const text = `Play free games at ${BRAND.name} and win products, gift cards and discounts!`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `${BRAND.name} Play & Win`, text, url });
      return;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
}

const newNonce = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success('Code copied', { description: 'Paste it at checkout.' });
  } catch {
    toast.error('Could not copy the code', { description: `Write it down: ${code}` });
  }
}

function MyPrizes({ results }: { results: PlayResult[] }) {
  const [claiming, setClaiming] = useState<PlayResult | null>(null);
  const wins = results.filter((r) => r.won).sort((a, b) => b.playedAtMs - a.playedAtMs);
  // Opened from Account > My prizes: bring the list into view.
  const fromLink = typeof window !== 'undefined' && window.location.hash === '#my-prizes';
  useEffect(() => {
    if (!fromLink) return;
    const t = window.setTimeout(() => document.getElementById('my-prizes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    return () => window.clearTimeout(t);
  }, [fromLink]);
  if (wins.length === 0) {
    if (!fromLink) return null;
    return (
      <section aria-labelledby="my-prizes" className="mx-auto mt-14 w-full max-w-2xl scroll-mt-24">
        <h2 id="my-prizes" className="font-heading text-2xl text-foreground">My prizes</h2>
        <p className="mt-2 text-sm text-muted-foreground">No prizes yet. Play a game above: anything you win shows up here.</p>
      </section>
    );
  }
  const now = Date.now();
  return (
    <section aria-labelledby="my-prizes" className="mx-auto mt-14 w-full max-w-2xl scroll-mt-24">
      <h2 id="my-prizes" className="font-heading text-2xl text-foreground">My prizes</h2>
      <ul className="mt-4 divide-y divide-border overflow-hidden rounded-panel bg-card shadow-panel ring-1 ring-border">
        {wins.map((r) => {
          const points = r.prizeType === 'points';
          const gift = r.prizeType === 'gift';
          const step = r.giftStatus || 'unclaimed';
          const expired = !points && r.expiresAtMs > 0 && r.expiresAtMs < now && !(gift && step !== 'unclaimed');
          return (
            <li key={r.orderId} className={cn('flex items-center gap-4 px-4 py-4 sm:px-5', expired && 'opacity-60')}>
              <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-highlight-soft/25 text-primary">
                {r.productImage ? (
                  <img src={mediaPreviewUrl(r.productImage) || r.productImage} alt="" className="size-11 rounded-full object-cover" />
                ) : points ? (
                  <Wallet aria-hidden="true" className="size-5" />
                ) : (
                  <Gift aria-hidden="true" className="size-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-foreground">{r.label}</p>
                {points ? (
                  <p className="truncate text-xs text-muted-foreground">Added to your Rewards wallet · {formatDate(r.playedAtMs)}</p>
                ) : gift ? (
                  <p className="text-xs text-muted-foreground">
                    {expired ? `Claim time ended ${formatDate(r.expiresAtMs)}` : step === 'unclaimed' ? `Claim before ${formatDate(r.expiresAtMs)}` : step === 'rejected' && r.giftNote ? `${GIFT_STEP[step]}: ${r.giftNote}` : GIFT_STEP[step]}
                  </p>
                ) : (
                <p className="truncate text-xs text-muted-foreground">
                  <span className="font-mono font-semibold tracking-wider text-foreground/80">{r.couponCode}</span>
                  {' · '}
                  {expired ? 'expired ' : 'use before '}
                  {formatDate(r.expiresAtMs)}
                </p>
                )}
              </div>
              {gift && step === 'unclaimed' && !expired && (
                <Button size="sm" className="rounded-full" onClick={() => setClaiming(r)}>
                  Claim
                </Button>
              )}
              {!points && !gift && !expired && (
                <IconButton label={`Copy code ${r.couponCode}`} size="sm" onClick={() => void copyCode(r.couponCode)}>
                  <Copy />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
      {claiming && (
        <GiftClaimDialog
          playId={claiming.orderId}
          label={claiming.label}
          open
          onOpenChange={(v) => !v && setClaiming(null)}
        />
      )}
    </section>
  );
}

function HowItWorks({ freePerDay }: { freePerDay: number }) {
  const steps = [
    freePerDay > 0
      ? { icon: Sparkles, title: 'Sign in every day', text: `Play ${freePerDay} free game${freePerDay === 1 ? '' : 's'} a day. Every paid order adds a bonus game.` }
      : { icon: Sparkles, title: 'Order and pay online', text: 'Every paid order gives you one free game.' },
    { icon: Dices, title: 'Pick a game', text: 'Spin the wheel, pull the slot lever or scratch a card.' },
    { icon: PartyPopper, title: 'Win rewards', text: 'Points go to your Rewards wallet, gifts come to your home, discount codes work on your next order.' },
  ];
  return (
    <section aria-labelledby="how-play" className="mx-auto mt-14 w-full max-w-3xl">
      <h2 id="how-play" className="text-center font-heading text-2xl text-foreground">How it works</h2>
      <ol className="mt-6 grid gap-6 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-panel">
              <s.icon aria-hidden="true" className="size-5" />
            </span>
            <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Step {i + 1}</p>
            <p className="mt-1 font-semibold text-foreground">{s.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const PlayWin = () => {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [live, setLive] = useState<PlaySettingsLive | null>(DEMO ? demoLive : null);
  const [orders, setOrders] = useState<Order[] | null>(DEMO ? demoOrders : null);
  const [results, setResults] = useState<PlayResult[] | null>(DEMO ? [] : null);
  const [game, setGame] = useState<PlayGame | null>(null);
  const [justPlayed, setJustPlayed] = useState<PlayResult | null>(null);
  const [failed, setFailed] = useState(false);
  const nonce = useRef(newNonce());
  const signedIn = DEMO || !!user;

  useEffect(() => (DEMO ? undefined : subscribePlaySettings(setLive)), []);
  useEffect(() => {
    if (DEMO || !user) return;
    const stopOrders = subscribeToUserOrders(user.uid, setOrders, () => setFailed(true));
    const stopResults = subscribePlayResults(user.uid, setResults, () => setFailed(true));
    return () => {
      stopOrders();
      stopResults();
    };
  }, [user]);

  // The result just shown counts at once, even before the live list catches up.
  const playedList = useMemo(() => {
    const list = results || [];
    return justPlayed && !list.some((r) => r.orderId === justPlayed.orderId) ? [...list, justPlayed] : list;
  }, [results, justPlayed]);
  const played = useMemo(() => new Set(playedList.map((r) => r.orderId)), [playedList]);
  const freeLeft = live && results ? freeGamesLeft(playedList, live, Date.now()) : 0;
  const freePerDay = live?.settings.freePerDay ?? 0;
  const chances = useMemo<Chance[]>(() => {
    const fromOrders: Chance[] = (live && orders ? openChances(orders, played, live, Date.now()) : []).map((o) => ({
      id: o.id,
      kind: 'order',
      title: `#${o.orderId} · ${formatINR(Number(o.total) || 0)}`,
      tag: `Order ${o.orderId}`,
    }));
    const free: Chance[] = freeLeft > 0 ? [{ id: 'free', kind: 'free', title: `Free game · ${freeLeft} left today`, tag: 'Free game' }] : [];
    return [...fromOrders, ...free];
  }, [live, orders, played, freeLeft]);
  const games = useMemo(() => (live ? PLAY_GAMES.filter((g) => live.settings.games[g]) : []), [live]);
  const activeGame = game && games.includes(game) ? game : games[0];
  // The slot reels show the store's own products (the client's ask); icons stand in until they load.
  const [slotPictures, setSlotPictures] = useState<string[]>([]);
  useEffect(() => {
    if (activeGame !== 'slot' || slotPictures.length) return;
    let live = true;
    getActiveProducts()
      .then((list) => {
        const pics = list
          .filter((p) => (p.inventory?.stock ?? 0) > 0)
          .map((p) => p.media?.thumbnail || p.media?.images?.[0])
          .filter((u): u is string => !!u)
          .map((u) => mediaPreviewUrl(u) || u)
          .sort(() => Math.random() - 0.5)
          .slice(0, 6);
        if (live) setSlotPictures(pics);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [activeGame, slotPictures.length]);
  const wanted = params.get('order');
  // The game being played stays on screen until its animation ends: the server saves the play
  // before the reels stop, which would otherwise move the page to the next chance mid-game.
  const [locked, setLocked] = useState<Chance | null>(null);
  const current = locked || chances.find((o) => o.id === wanted) || chances[0] || null;
  const segments = useMemo(() => wheelSegments(live?.settings || DEFAULT_PLAY_SETTINGS), [live]);
  const showingResult = !!justPlayed;
  const otherChances = chances;

  const pick = (id: string) => {
    setJustPlayed(null);
    setLocked(null);
    const next = new URLSearchParams(params);
    next.set('order', id);
    setParams(next, { replace: true });
  };

  const onPlay = async (): Promise<PlayResult | null> => {
    if (!current || !activeGame) return null;
    if (DEMO) {
      await new Promise((r) => setTimeout(r, 900));
      const s = demoLive.settings;
      const i = drawPlayPrize(s, Math.floor(Math.random() * playTotalWeight(s)));
      const p = s.prizes[i];
      const day = playDayKey(Date.now());
      const r: PlayResult = {
        orderId:
          current.kind === 'free'
            ? freePlayIds(day, s.freePerDay).find((id) => !played.has(id)) || `free-${day}-x`
            : current.id,
        orderNumber: current.kind === 'free' ? 'Free game' : current.tag.replace('Order ', ''),
        game: activeGame,
        won: i >= 0,
        prizeIndex: i,
        prizeType: p ? p.type : '',
        points: p?.type === 'points' ? p.value : 0,
        giftStatus: p?.type === 'gift' ? 'unclaimed' : '',
        label: p ? playPrizeLabel(p) : '',
        terms: p ? playPrizeTerms(p) : '',
        couponCode: p && p.type !== 'gift' && p.type !== 'points' ? playCouponCode(Array.from({ length: 6 }, () => Math.floor(Math.random() * 1e6))) : '',
        expiresAtMs: p ? Date.now() + p.validDays * 86_400_000 : 0,
        playedAtMs: Date.now(),
      };
      return r;
    }
    const playing = current;
    setLocked(playing);
    const reply = playing.kind === 'free' ? await requestPlay('free', activeGame, nonce.current) : await requestPlay(playing.id, activeGame);
    if (reply.ok === true) return reply.result;
    setLocked(null);
    const { reason } = reply as Extract<typeof reply, { ok: false }>;
    if (reason === 'daily_limit') toast.error("You've played today's free games", { description: 'Come back tomorrow for more free games.' });
    else if (reason === 'no_chance' && current.kind === 'free') toast.error('Free games are not running right now');
    else if (reason === 'no_chance') toast.error('This order has no game to play', { description: 'Only online-paid orders give a chance, within a few days of the order.' });
    else if (reason === 'missing') toast.error('We could not find this order', { description: 'Refresh the page and try again.' });
    else toast.error('Could not reach the game', { description: 'Check your connection and try again.' });
    return null;
  };

  const onFinished = (r: PlayResult) => {
    nonce.current = newNonce();
    setJustPlayed(r);
    setLocked(null);
    if (DEMO) setResults((prev) => [...(prev || []), r]);
  };

  const playAgain = otherChances.length > 0 ? () => pick(otherChances[0].id) : undefined;

  const loading = !DEMO && (authLoading || !live || (user && (orders === null || results === null) && !failed));

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="mx-auto flex w-full max-w-[22rem] flex-col items-center gap-6">
        <Skeleton className="aspect-square w-full rounded-full" />
        <Skeleton className="h-11 w-64 rounded-full" />
      </div>
    );
  } else if (!live!.settings.enabled) {
    body = (
      <EmptyState
        icon={Gift}
        title="Games are taking a break"
        description="Play & Win is not running right now. Check back soon."
        action={{ label: 'Shop now', to: '/products' }}
      />
    );
  } else if (!signedIn) {
    body = (
      <EmptyState
        icon={LogIn}
        title="Sign in to play"
        description={freePerDay > 0 ? 'Play free games every day and win points, gift cards and discounts.' : 'Every online-paid order gives you a free game with discount prizes.'}
        action={{ label: 'Sign in', to: '/login' }}
        secondaryAction={{ label: 'Shop now', to: '/products' }}
      />
    );
  } else if (failed) {
    body = (
      <EmptyState
        icon={Gift}
        title="Could not load your games"
        description="Check your connection and refresh the page."
        action={{ label: 'Try again', onClick: () => window.location.reload() }}
      />
    );
  } else if (showingResult) {
    body = <PrizeCard result={justPlayed!} celebrate onPlayAgain={playAgain} />;
  } else if (!current) {
    body = (
      <EmptyState
        icon={freePerDay > 0 ? CalendarClock : Gift}
        title={freePerDay > 0 ? "You've played today's free games" : 'No games left to play'}
        description={
          freePerDay > 0
            ? `Come back tomorrow for ${freePerDay} more free game${freePerDay === 1 ? '' : 's'}. Every online-paid order${live!.settings.minOrder > 0 ? ` of ${formatINR(live!.settings.minOrder)} or more` : ''} gives you a bonus game too.`
            : `Pay online for an order${live!.settings.minOrder > 0 ? ` of ${formatINR(live!.settings.minOrder)} or more` : ''} to get your next free game.`
        }
        action={{ label: 'Shop now', to: '/products' }}
      />
    );
  } else {
    body = (
      <div className="mx-auto w-full max-w-xl">
        {chances.length > 1 && (
          <div className="mb-6">
            <p className="mb-2 text-center text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {chances.length} ways to play · pick one
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {chances.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => pick(o.id)}
                  aria-pressed={o.id === current.id}
                  className={cn(
                    'min-h-11 rounded-full border px-4 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    o.id === current.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:border-primary/50',
                  )}
                >
                  {o.title}
                </button>
              ))}
            </div>
          </div>
        )}
        {games.length > 1 && (
          <div role="tablist" aria-label="Choose a game" className="mx-auto mb-8 grid max-w-md grid-cols-3 gap-1 rounded-full bg-muted p-1">
            {games.map((g) => {
              const G = GAME_NAMES[g];
              const on = g === activeGame;
              return (
                <button
                  key={g}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setGame(g)}
                  className={cn(
                    'flex min-h-11 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm',
                    on ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <G.icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="truncate sm:hidden">{G.short}</span>
                  <span className="hidden truncate sm:inline">{G.label}</span>
                </button>
              );
            })}
          </div>
        )}
        <div key={`${current.id}-${activeGame}`}>
          {activeGame === 'wheel' && <SpinWheel segments={segments} onPlay={onPlay} onFinished={onFinished} />}
          {activeGame === 'slot' && <SlotMachine onPlay={onPlay} onFinished={onFinished} pictures={slotPictures} />}
          {activeGame === 'scratch' && <ScratchGame tag={current.tag} onPlay={onPlay} onFinished={onFinished} />}
        </div>
        <p className="mt-5 text-center text-xs text-muted-foreground">
          {current.kind === 'free'
            ? `Free game: ${freeLeft} of ${freePerDay} left today. More free games tomorrow.`
            : `Bonus game for order ${current.tag.replace('Order ', '#')}. One play per order.`}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh tx-paper">
      <div className="hidden lg:block">
        <Header />
      </div>
      <header className="tx-sheet sticky top-0 z-sticky border-b border-foreground/[0.08] lg:hidden">
        <div className="flex items-center gap-1 px-2 py-1.5">
          <IconButton label="Back" onClick={() => navigate(-1)}>
            <ArrowLeft />
          </IconButton>
          <p className="font-heading text-xl font-semibold tracking-tight text-foreground">Play &amp; Win</p>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="px-4 pb-20 pt-8 outline-none sm:px-6 lg:pt-14">
        <div className="mx-auto mb-10 max-w-xl text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-primary">
            {wanted && wanted !== 'free' ? 'Thank you for shopping' : 'Free games every day'}
          </p>
          <h1 className="mt-2 font-heading text-4xl leading-tight text-foreground sm:text-5xl">Play &amp; Win</h1>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
            {freePerDay > 0
              ? `Play ${freePerDay} free game${freePerDay === 1 ? '' : 's'} every day, plus a bonus game with every paid order. Win products, points, gift cards and discounts.`
              : 'Every paid order gives you a free game. Win a discount code for your next order.'}
          </p>
        </div>
        {body}
        <div className="mt-8 flex justify-center">
          <Button variant="outline" className="rounded-full" onClick={() => void sharePlay()}>
            <Share2 aria-hidden="true" /> Share with friends
          </Button>
        </div>
        {signedIn && results && <MyPrizes results={results} />}
        <HowItWorks freePerDay={freePerDay} />
      </main>
      <Footer />
    </div>
  );
};

export default PlayWin;
