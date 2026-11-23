import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Gift, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import ThemeToggle from '@/components/ThemeToggle';
import { CopyrightLine, CreditLine } from '@/components/footer/FooterLegal';
import { GiftScratchStage } from '@/components/scratch/GiftScratchStage';
import { useTheme } from '@/contexts/ThemeContext';
import { BRAND } from '@/config/brand';
import { LOGO } from '@/config/logoSize';
import { usePageMeta } from '@/hooks/usePageMeta';
import { GIFT_ID_RE, giftCardView, type GiftScratchCard } from '@/lib/giftScratch';
import { getGiftScratchCard, markGiftScratched } from '@/services/giftScratchService';

/**
 * Dev-only sample cards, so the page can be seen without live data:
 * /scratch/demo, /scratch/demo-text, /scratch/demo-scratched, /scratch/demo-off.
 * `import.meta.env.DEV` is false in a production build, so this is dropped there.
 */
const DEMO: Record<string, GiftScratchCard> | null = import.meta.env.DEV
  ? (() => {
      const base: GiftScratchCard = {
        id: 'demo',
        recipientName: 'Lakshmi',
        prizeType: 'coupon',
        couponCode: 'DEMO10',
        couponHeadline: '10% OFF',
        couponTerms: 'on orders above ₹999',
        prizeText: '',
        message: 'Thank you for visiting our stall. Here is a small gift from us.',
        status: 'active',
        createdBy: 'demo',
        createdAtMs: Date.now() - 3_600_000,
        scratchedAtMs: 0,
      };
      return {
        demo: base,
        'demo-text': { ...base, id: 'demo-text', recipientName: '', prizeType: 'text', couponCode: '', couponHeadline: '', couponTerms: '', prizeText: 'Free gift on your next visit', message: '' },
        'demo-scratched': { ...base, id: 'demo-scratched', scratchedAtMs: Date.now() - 86_400_000 },
        'demo-off': { ...base, id: 'demo-off', status: 'disabled' },
      };
    })()
  : null;

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; card: GiftScratchCard };

/** Public page for a gift scratch card sent on WhatsApp. No login needed. */
const GiftScratch = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { resolvedTheme } = useTheme();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  usePageMeta({ title: 'Your scratch card', description: `A scratch card from ${BRAND.name}.`, noindex: true });

  useEffect(() => {
    const demo = DEMO?.[id];
    if (demo) {
      setState(demo.status === 'active' ? { kind: 'ready', card: demo } : { kind: 'missing' });
      return;
    }
    if (!GIFT_ID_RE.test(id)) {
      setState({ kind: 'missing' });
      return;
    }
    let live = true;
    setState({ kind: 'loading' });
    getGiftScratchCard(id)
      .then((card) => {
        if (!live) return;
        setState(card && giftCardView(card) !== 'off' ? { kind: 'ready', card } : { kind: 'missing' });
      })
      .catch((err: { code?: string }) => {
        if (!live) return;
        // A refused read is a card that cannot be shown; anything else may be the connection.
        setState(err?.code === 'permission-denied' || err?.code === 'not-found' ? { kind: 'missing' } : { kind: 'error' });
      });
    return () => {
      live = false;
    };
  }, [id, attempt]);

  const onScratched = useCallback(() => {
    if (DEMO?.[id]) return;
    // The prize is already on screen; the stamp only tells the shop it was opened.
    markGiftScratched(id).catch((err) => console.warn('[giftScratch] could not mark scratched:', err));
  }, [id]);

  const card = state.kind === 'ready' ? state.card : null;
  const name = card?.recipientName;

  return (
    <div className="tx-paper flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-foreground/[0.07]">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-4 px-4 sm:px-8">
          <Link to="/" aria-label={`${BRAND.name} home`} className="flex items-center rounded-control">
            <img
              src={resolvedTheme === 'dark' ? '/white_logo.webp' : '/black_logo.webp'}
              alt=""
              width={LOGO.width}
              height={LOGO.height}
              decoding="async"
              className="h-10 w-auto"
            />
          </Link>
          <div className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <Link to="/products">Visit the store</Link>
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pb-14 pt-8 sm:pt-14">
        <div className="mx-auto w-full max-w-[440px]">
          {state.kind === 'loading' && (
            <div aria-busy="true" aria-label="Loading your scratch card">
              <Skeleton className="mx-auto h-3 w-28" />
              <Skeleton className="mx-auto mt-3 h-8 w-64" />
              <Skeleton className="mt-8 aspect-[16/11] w-full rounded-panel" />
              <Skeleton className="mt-4 h-11 w-full" />
            </div>
          )}

          {state.kind === 'missing' && (
            <div className="text-center">
              <div className="mx-auto grid size-14 place-items-center rounded-full bg-muted text-foreground/60">
                <Gift className="size-6" aria-hidden="true" />
              </div>
              <h1 className="mt-5 font-heading text-2xl font-semibold tracking-tight">This scratch card is not available</h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                The link may be incomplete, or the card was switched off. Check the link you were sent, or ask {BRAND.name} for a new
                one.
              </p>
              <Button asChild className="mt-6 w-full">
                <Link to="/products">Visit the store</Link>
              </Button>
            </div>
          )}

          {state.kind === 'error' && (
            <Notice
              tone="warning"
              role="alert"
              title="Couldn't open your scratch card"
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  <RefreshCw aria-hidden="true" /> Try again
                </Button>
              }
            >
              Check your internet connection and try again.
            </Notice>
          )}

          {card && (
            <>
              <div className="mb-6 text-center">
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-highlight">A gift from {BRAND.name}</p>
                <h1 className="mt-2 font-heading text-[clamp(1.6rem,6.5vw,2rem)] font-semibold leading-tight tracking-tight [overflow-wrap:anywhere]">
                  {card.scratchedAtMs > 0
                    ? name
                      ? `${name}, here is your prize`
                      : 'Here is your prize'
                    : name
                      ? `${name}, scratch your card`
                      : 'Scratch your card'}
                </h1>
                {card.message && (
                  <p className="mx-auto mt-3 max-w-[36ch] text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {card.message}
                  </p>
                )}
              </div>
              <GiftScratchStage card={card} onScratched={onScratched} />
            </>
          )}
        </div>
      </main>

      <footer className="tx-slate text-charcoal-foreground">
        <div className="mx-auto flex max-w-[1120px] flex-col items-center gap-1 px-4 py-6 text-center text-xs text-charcoal-foreground/65 sm:flex-row sm:justify-between sm:px-8">
          <CopyrightLine />
          <CreditLine />
        </div>
      </footer>
    </div>
  );
};

export default GiftScratch;
