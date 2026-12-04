import { useRef, useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScratchFoil } from '@/components/scratch/ScratchFoil';
import { PrizeFaceShell, ScratchCardFrame } from '@/components/scratch/ScratchCardFrame';
import type { PlayResult } from '@/lib/playWin';

export interface ScratchGameProps {
  /** Top-right of the card: "Order ICQ-1042" or "Free game". */
  tag: string;
  onPlay: () => Promise<PlayResult | null>;
  onFinished: (r: PlayResult) => void;
  disabled?: boolean;
}

/**
 * Scratch the card: the first stroke asks the server, so the prize is already
 * under the foil by the time half of it is scratched off. Reveal prize is the
 * keyboard path.
 */
export function ScratchGame({ tag, onPlay, onFinished, disabled }: ScratchGameProps) {
  const [result, setResult] = useState<PlayResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const pending = useRef<Promise<PlayResult | null> | null>(null);
  const reported = useRef(false);

  const ask = () => {
    if (!pending.current) {
      setAsking(true);
      pending.current = onPlay().then((r) => {
        setAsking(false);
        if (!r) {
          // Failed: a fresh foil, try again.
          pending.current = null;
          setCleared(false);
          setResetKey((k) => k + 1);
        } else setResult(r);
        return r;
      });
    }
    return pending.current;
  };

  const reveal = async () => {
    if (disabled) return;
    setCleared(true);
    const r = await ask();
    if (r && !reported.current) {
      reported.current = true;
      onFinished(r);
    }
  };

  const shown = cleared && !!result;

  return (
    <div className="mx-auto w-full max-w-[22rem]">
      <ScratchCardFrame
        topRight={tag}
        ariaLabel={shown ? (result!.won ? `You won ${result!.label}` : 'Better luck next time') : 'Scratch card, not scratched yet'}
        footer={<span>{shown ? 'Prize saved to My prizes' : 'Scratch with your finger or mouse'}</span>}
      >
        <PrizeFaceShell revealed={shown} sheen={shown && !!result?.won}>
          {result ? (
            <div className="relative px-4">
              {result.won ? (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-foreground">You won</p>
                  <p className="mt-1 font-heading text-3xl text-primary">{result.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {result.prizeType === 'points' ? 'added to your wallet' : result.prizeType === 'gift' ? 'free gift for you' : 'on your next order'}
                  </p>
                </>
              ) : (
                <>
                  <p className="font-heading text-2xl text-primary">So close!</p>
                  <p className="mt-1 text-xs text-muted-foreground">Better luck next game</p>
                </>
              )}
            </div>
          ) : (
            <div className="relative flex flex-col items-center gap-2 text-muted-foreground">
              {asking ? <Loader2 className="size-7 animate-spin" aria-hidden="true" /> : <Gift className="size-8" aria-hidden="true" />}
              <p className="text-xs">{asking ? 'Picking your prize…' : 'A prize is waiting'}</p>
            </div>
          )}
        </PrizeFaceShell>
        {!disabled && (
          <ScratchFoil
            resetKey={resetKey}
            fading={shown}
            onFirstStroke={() => void ask()}
            onCleared={() => void reveal()}
          />
        )}
      </ScratchCardFrame>
      <div className="mt-6 flex justify-center">
        <Button size="lg" variant="outline" className="w-full max-w-xs rounded-full" onClick={() => void reveal()} disabled={disabled || shown || asking}>
          {asking && <Loader2 className="animate-spin" aria-hidden="true" />}
          Reveal prize
        </Button>
      </div>
    </div>
  );
}
