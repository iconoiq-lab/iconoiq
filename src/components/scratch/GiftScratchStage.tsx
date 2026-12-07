import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScratchFoil } from '@/components/scratch/ScratchFoil';
import { PrizeFaceShell, ScratchCardFrame } from '@/components/scratch/ScratchCardFrame';
import { formatDate } from '@/lib/format';
import { giftPrizeSummary, type GiftScratchCard } from '@/lib/giftScratch';
import { rememberGiftPrize } from '@/lib/redeemReminder';

/** The prize under the foil: a coupon's headline and code, or the custom line. */
function GiftFace({ card, revealed }: { card: GiftScratchCard; revealed: boolean }) {
  return (
    <PrizeFaceShell revealed={revealed} sheen={revealed}>
      <p className="relative text-[10px] font-bold uppercase tracking-[0.24em] text-highlight">You won</p>
      {card.prizeType === 'coupon' ? (
        <>
          <p className="relative mt-1.5 px-4 font-heading text-[clamp(2.25rem,11vw,3.25rem)] font-bold leading-none tracking-tight text-primary tabular-nums">
            {card.couponHeadline || 'A coupon'}
          </p>
          <p className="relative mt-2 text-[11px] font-bold uppercase tracking-[0.2em] text-foreground">
            Code {card.couponCode}
          </p>
        </>
      ) : (
        <p className="relative mt-2 line-clamp-3 px-6 font-heading text-[clamp(1.25rem,5.6vw,1.6rem)] font-semibold leading-snug tracking-tight text-foreground [overflow-wrap:anywhere]">
          {card.prizeText}
        </p>
      )}
    </PrizeFaceShell>
  );
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success('Code copied', { description: 'Paste it at checkout.' });
  } catch {
    toast.error('Could not copy the code', { description: `Write it down: ${code}` });
  }
}

export interface GiftScratchStageProps {
  card: GiftScratchCard;
  /** Called once, when this visit reveals a card that was not scratched before. */
  onScratched: () => void;
}

/**
 * A gift card shared on WhatsApp: the prize is already chosen, so scratching
 * only uncovers it. A card scratched before opens revealed. Once uncovered, this
 * device remembers the prize so the shopping pages can remind the customer.
 */
export function GiftScratchStage({ card, onScratched }: GiftScratchStageProps) {
  const wasScratched = card.scratchedAtMs > 0;
  const [revealedAt, setRevealedAt] = useState(wasScratched ? card.scratchedAtMs : 0);
  const revealed = revealedAt > 0;

  useEffect(() => {
    if (revealed && card.status === 'active') rememberGiftPrize(card);
  }, [revealed, card]);

  const reveal = () => {
    if (revealed) return;
    setRevealedAt(Date.now());
    onScratched();
  };

  return (
    <div>
      <ScratchCardFrame
        topRight={card.recipientName ? `For ${card.recipientName}` : 'A gift for you'}
        ariaLabel={revealed ? `You won ${giftPrizeSummary(card)}` : 'Scratch card, not revealed yet'}
        footer={<span>{revealed ? `Scratched ${formatDate(revealedAt)}` : 'Scratch the silver foil'}</span>}
      >
        <GiftFace card={card} revealed={revealed && !wasScratched} />
        {!wasScratched && <ScratchFoil resetKey={0} fading={revealed} onFirstStroke={() => {}} onCleared={reveal} />}
      </ScratchCardFrame>

      <div role="status" className={revealed ? 'mt-5' : undefined}>
        {revealed && (
          <div className={wasScratched ? undefined : 'sw-pop'}>
            {card.prizeType === 'coupon' ? (
              <>
                <p className="text-center text-sm leading-relaxed text-foreground">
                  <span className="font-semibold">{card.couponHeadline || 'Your coupon'}</span>
                  {card.couponTerms ? <span className="text-muted-foreground"> {card.couponTerms}.</span> : null}{' '}
                  <span className="text-muted-foreground">Use this code at checkout.</span>
                </p>
                <div className="mt-4 flex items-center gap-2 rounded-card border border-dashed border-primary/45 bg-primary/[0.06] p-2 pl-4">
                  <span className="sr-only">Coupon code</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-lg font-bold tracking-[0.12em] text-foreground">
                    {card.couponCode}
                  </span>
                  <Button type="button" variant="outline" size="sm" onClick={() => void copyCode(card.couponCode)}>
                    <Copy aria-hidden="true" /> Copy
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-center text-sm leading-relaxed text-foreground">
                <span className="font-semibold">
                  {card.prizeText}
                  {/[.!?]$/.test(card.prizeText) ? '' : '.'}
                </span>{' '}
                <span className="text-muted-foreground">Keep this link: it shows your prize whenever you open it.</span>
              </p>
            )}
            <Button asChild className="mt-4 w-full">
              <Link to="/products">
                Shop now <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
        )}
      </div>

      {!revealed && (
        <>
          <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
            Scratch the foil with your finger to see your prize.
          </p>
        </>
      )}
    </div>
  );
}
