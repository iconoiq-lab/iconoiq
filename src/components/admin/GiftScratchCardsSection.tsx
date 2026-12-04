import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Gift, Link2, MessageCircle, Power, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { BRAND } from '@/config/brand';
import { describeError } from '@/lib/errorMessage';
import { formatDate } from '@/lib/format';
import {
  GIFT_LIMITS,
  cleanGiftDraft,
  giftCardLink,
  giftCardView,
  giftPrizeSummary,
  giftShareText,
  waPhone,
  whatsappShareUrl,
  type GiftPrizeType,
  type GiftScratchCard,
} from '@/lib/giftScratch';
import { couponHeadline, couponTerms, isCouponLive, subscribeCoupons, type Coupon } from '@/services/couponService';
import {
  createGiftScratchCard,
  setGiftScratchStatus,
  subscribeGiftScratchCards,
} from '@/services/giftScratchService';

const origin = () => window.location.origin;

/** The small print saved on the card: the coupon's conditions and end date. */
function couponSmallPrint(c: Coupon): string {
  const parts = [couponTerms(c)].filter(Boolean);
  if (c.validTo) parts.push(`valid till ${formatDate(c.validTo.toMillis())}`);
  return parts.join(' · ');
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error(`Could not copy the ${what.toLowerCase()}`);
  }
}

function ShareButtons({ card, phone = '' }: { card: GiftScratchCard; phone?: string }) {
  const link = giftCardLink(card.id, origin());
  const wa = whatsappShareUrl(giftShareText(card, link, BRAND.name), phone);
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm">
        <a href={wa} target="_blank" rel="noopener noreferrer">
          <MessageCircle aria-hidden="true" /> Share on WhatsApp
        </a>
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={() => void copyText(link, 'Link')}>
        <Copy aria-hidden="true" /> Copy link
      </Button>
    </div>
  );
}

function CardStatus({ card }: { card: GiftScratchCard }) {
  const view = giftCardView(card);
  if (view === 'off') return <StatusBadge tone="neutral" label="Switched off" />;
  if (view === 'scratched') return <StatusBadge tone="success" label={`Scratched ${formatDate(card.scratchedAtMs)}`} />;
  return <StatusBadge tone="info" label="Not scratched yet" />;
}

/**
 * Admin > Commerce settings > Scratch & Win: gift scratch cards sent on
 * WhatsApp. The admin picks a prize (a store coupon or a custom line), gets a
 * /scratch/<id> link to share, and sees which cards were scratched.
 */
export function GiftScratchCardsSection() {
  const { user } = useAuth();
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [cards, setCards] = useState<GiftScratchCard[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [prizeType, setPrizeType] = useState<GiftPrizeType>('coupon');
  const [couponId, setCouponId] = useState('');
  const [prizeText, setPrizeText] = useState('');
  const [message, setMessage] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ id: string; phone: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => subscribeCoupons((items) => setCoupons(items.filter((c) => !c.partner && c.source !== 'play-win'))), []);

  useEffect(() => {
    setListError(null);
    return subscribeGiftScratchCards(
      (next) => {
        setCards(next);
        setListError(null);
      },
      (err) => {
        console.error(err);
        setListError(describeError(err));
      },
    );
  }, [attempt]);

  const sortedCoupons = useMemo(() => {
    if (!coupons) return [];
    const now = new Date();
    return [...coupons].sort((a, b) => Number(isCouponLive(b, now)) - Number(isCouponLive(a, now)));
  }, [coupons]);
  const chosen = sortedCoupons.find((c) => c.id === couponId) ?? null;
  const phoneDigits = waPhone(phone);
  const createdCard = created ? cards?.find((c) => c.id === created.id) ?? null : null;

  const create = async () => {
    if (!user) return;
    if (phoneDigits === null) {
      toast.error('Check the WhatsApp number', { description: 'Use a 10-digit mobile number, or leave it empty.' });
      return;
    }
    const draft = cleanGiftDraft({
      recipientName: name,
      prizeType,
      couponCode: chosen?.code ?? '',
      couponHeadline: chosen ? couponHeadline(chosen) : '',
      couponTerms: chosen ? couponSmallPrint(chosen) : '',
      prizeText,
      message,
    });
    if (draft.ok === false) {
      toast.error(draft.error);
      return;
    }
    setCreating(true);
    try {
      const id = await createGiftScratchCard(draft.data, user.uid);
      setCreated({ id, phone: phoneDigits });
      setName('');
      setPhone('');
      setPrizeText('');
      setMessage('');
      toast.success('Scratch card made', { description: 'Share the link on WhatsApp.' });
    } catch (err) {
      console.error(err);
      toast.error('Could not make the scratch card', { description: describeError(err) });
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (card: GiftScratchCard) => {
    setBusyId(card.id);
    const next = card.status === 'active' ? 'disabled' : 'active';
    try {
      await setGiftScratchStatus(card.id, next);
      toast.success(next === 'active' ? 'Card switched on' : 'Card switched off', {
        description: next === 'active' ? 'The link works again.' : 'The link now says the card is not available.',
      });
    } catch (err) {
      console.error(err);
      toast.error('Could not change the card', { description: describeError(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-6 rounded-card border border-border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="gsc-title">
      <div className="mb-5 flex items-start gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-muted text-foreground/70">
          <Gift className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="gsc-title" className="text-base font-semibold text-foreground">Gift scratch card to share on WhatsApp</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Make a card with a prize and send its link. The person opens it, scratches it and sees the prize, no login needed.
            Separate from the cards customers get after orders.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="gsc-name" className="text-sm">Name (optional)</Label>
          <Input
            id="gsc-name"
            value={name}
            maxLength={GIFT_LIMITS.name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Shown on the card"
            className="mt-1.5"
          />
        </div>
        <div>
          <Label htmlFor="gsc-phone" className="text-sm">WhatsApp number (optional)</Label>
          <Input
            id="gsc-phone"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="10-digit mobile"
            aria-invalid={phoneDigits === null || undefined}
            aria-describedby="gsc-phone-hint"
            className="mt-1.5 tabular-nums"
          />
          <p id="gsc-phone-hint" className="mt-1.5 text-xs text-muted-foreground">
            {phoneDigits === null
              ? 'Not a phone number yet.'
              : 'Opens their chat directly. Not saved. Empty = choose the chat in WhatsApp.'}
          </p>
        </div>
      </div>

      <fieldset className="mt-5">
        <legend className="text-sm font-medium text-foreground">Prize</legend>
        <RadioGroup
          value={prizeType}
          onValueChange={(v) => setPrizeType(v as GiftPrizeType)}
          className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          <Label
            htmlFor="gsc-type-coupon"
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-border px-3 py-2 text-sm font-normal has-[:checked]:border-primary"
          >
            <RadioGroupItem id="gsc-type-coupon" value="coupon" /> A coupon code from the store
          </Label>
          <Label
            htmlFor="gsc-type-text"
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-border px-3 py-2 text-sm font-normal has-[:checked]:border-primary"
          >
            <RadioGroupItem id="gsc-type-text" value="text" /> A custom prize
          </Label>
        </RadioGroup>
      </fieldset>

      {prizeType === 'coupon' ? (
        <div className="mt-4">
          <Label htmlFor="gsc-coupon" className="text-sm">Coupon</Label>
          {coupons === null ? (
            <Skeleton className="mt-1.5 h-10 w-full" />
          ) : sortedCoupons.length === 0 ? (
            <Notice tone="info" className="mt-1.5">
              No coupons yet. Make one in Admin &gt; Coupons, or choose a custom prize.
            </Notice>
          ) : (
            <Select value={couponId} onValueChange={setCouponId}>
              <SelectTrigger id="gsc-coupon" className="mt-1.5">
                <SelectValue placeholder="Choose a coupon" />
              </SelectTrigger>
              <SelectContent>
                {sortedCoupons.map((c) => {
                  const live = isCouponLive(c);
                  return (
                    <SelectItem key={c.id} value={c.id!} disabled={!live}>
                      {c.code} · {couponHeadline(c)}
                      {live ? '' : ' (not live)'}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
          {chosen && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              The card shows <span className="font-semibold text-foreground">{couponHeadline(chosen)}</span>
              {couponSmallPrint(chosen) ? `, ${couponSmallPrint(chosen)}` : ''}, and the code {chosen.code}. The coupon's own
              rules (uses, dates) still apply at checkout.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4">
          <Label htmlFor="gsc-text" className="text-sm">Custom prize</Label>
          <Input
            id="gsc-text"
            value={prizeText}
            maxLength={GIFT_LIMITS.prizeText}
            onChange={(e) => setPrizeText(e.target.value)}
            placeholder="Free gift on your next visit"
            className="mt-1.5"
          />
        </div>
      )}

      <div className="mt-4">
        <Label htmlFor="gsc-msg" className="text-sm">Message (optional)</Label>
        <Textarea
          id="gsc-msg"
          value={message}
          maxLength={GIFT_LIMITS.message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Shown above the card"
          rows={2}
          className="mt-1.5"
        />
      </div>

      <Button className="mt-5" onClick={() => void create()} disabled={creating || !user}>
        {creating ? <Spinner /> : <Gift aria-hidden="true" />} Make scratch card
      </Button>

      {created && (
        <div className="mt-5 rounded-card border border-primary/30 bg-primary/[0.05] p-4" role="status">
          <p className="text-sm font-semibold text-foreground">Card ready: send this link</p>
          <div className="mt-2 flex items-center gap-2 rounded-control border border-border bg-background px-3 py-2">
            <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{giftCardLink(created.id, origin())}</span>
          </div>
          <div className="mt-3">
            {createdCard ? (
              <ShareButtons card={createdCard} phone={created.phone} />
            ) : (
              <Skeleton className="h-9 w-64" />
            )}
          </div>
        </div>
      )}

      <h3 className="mb-2 mt-8 text-sm font-semibold text-foreground">Sent cards</h3>
      {listError ? (
        <Notice
          tone="danger"
          title="Could not load the sent cards"
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw aria-hidden="true" /> Retry
            </Button>
          }
        >
          {listError}
        </Notice>
      ) : cards === null ? (
        <div className="space-y-2" aria-label="Loading sent cards">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : cards.length === 0 ? (
        <p className="text-sm text-muted-foreground">No cards sent yet.</p>
      ) : (
        <ul className="divide-y divide-foreground/[0.07] overflow-hidden rounded-card border border-foreground/[0.08]">
          {cards.map((card) => (
            <li key={card.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{card.recipientName || 'No name'}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {giftPrizeSummary(card)} · made {card.createdAtMs ? formatDate(card.createdAtMs) : 'just now'}
                </p>
                <div className="mt-1.5">
                  <CardStatus card={card} />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {card.status === 'active' && <ShareButtons card={card} />}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void toggle(card)}
                  disabled={busyId === card.id}
                  aria-label={`${card.status === 'active' ? 'Switch off' : 'Switch on'} the card for ${card.recipientName || 'no name'}`}
                >
                  {busyId === card.id ? <Spinner /> : <Power aria-hidden="true" />}
                  {card.status === 'active' ? 'Switch off' : 'Switch on'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
