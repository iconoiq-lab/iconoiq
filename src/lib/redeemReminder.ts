/**
 * "You have something to redeem" reminder (client ask 2026-12-07): while a
 * customer shops, a small card at the side keeps telling them about rewards
 * they have not used yet: their reward points, and a gift scratch card prize
 * they uncovered on this device (gift cards are shared as a link, not tied to
 * an account, so the device remembers them).
 */
import type { GiftScratchCard } from '@/lib/giftScratch';

export interface SavedGiftPrize {
  id: string;
  prizeType: GiftScratchCard['prizeType'];
  couponCode: string;
  couponHeadline: string;
  prizeText: string;
  savedAtMs: number;
}

export interface ReminderLine {
  key: string;
  /** Short line for the pill and the card heading, e.g. "90 points to redeem". */
  title: string;
  detail: string;
  /** A coupon code the customer can copy. */
  code?: string;
}

export const GIFT_PRIZES_KEY = 'giftPrizes:v1';
export const GIFT_PRIZES_EVENT = 'giftprizes-change';
/** A remembered gift prize is dropped after 60 days. */
export const GIFT_PRIZE_MAX_AGE_MS = 60 * 24 * 3600 * 1000;
const MAX_SAVED = 5;

/** Keep only well-formed, recent entries, newest first, one per card. */
export function cleanGiftPrizes(raw: unknown, nowMs: number): SavedGiftPrize[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedGiftPrize[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const g = r as Record<string, unknown>;
    const id = typeof g.id === 'string' ? g.id : '';
    const prizeType = g.prizeType === 'coupon' || g.prizeType === 'text' ? g.prizeType : null;
    const savedAtMs = typeof g.savedAtMs === 'number' ? g.savedAtMs : 0;
    if (!id || !prizeType || seen.has(id) || nowMs - savedAtMs > GIFT_PRIZE_MAX_AGE_MS) continue;
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
    const prize: SavedGiftPrize = {
      id,
      prizeType,
      couponCode: str(g.couponCode),
      couponHeadline: str(g.couponHeadline),
      prizeText: str(g.prizeText),
      savedAtMs,
    };
    if (prizeType === 'coupon' ? !prize.couponCode : !prize.prizeText) continue;
    seen.add(id);
    out.push(prize);
  }
  return out.sort((a, b) => b.savedAtMs - a.savedAtMs).slice(0, MAX_SAVED);
}

export function addGiftPrize(list: SavedGiftPrize[], card: Pick<GiftScratchCard, 'id' | 'prizeType' | 'couponCode' | 'couponHeadline' | 'prizeText'>, nowMs: number): SavedGiftPrize[] {
  const kept = list.filter((g) => g.id !== card.id);
  const saved = list.find((g) => g.id === card.id)?.savedAtMs ?? nowMs;
  return cleanGiftPrizes(
    [{ id: card.id, prizeType: card.prizeType, couponCode: card.couponCode, couponHeadline: card.couponHeadline, prizeText: card.prizeText, savedAtMs: saved }, ...kept],
    nowMs,
  );
}

/** The lines the reminder shows: points first, then each gift prize. Empty = no reminder. */
export function reminderLines({
  points,
  pointValue,
  gifts,
}: {
  points: number;
  pointValue: number;
  gifts: SavedGiftPrize[];
}): ReminderLine[] {
  const lines: ReminderLine[] = [];
  const whole = Math.floor(points);
  if (whole >= 1) {
    const worth = Math.round(whole * pointValue);
    lines.push({
      key: 'points',
      title: `${whole.toLocaleString('en-IN')} ${whole === 1 ? 'point' : 'points'} to redeem`,
      detail: worth > 0 ? `Worth ₹${worth.toLocaleString('en-IN')}. Use them at checkout.` : 'Use them at checkout.',
    });
  }
  for (const g of gifts) {
    if (g.prizeType === 'coupon') {
      lines.push({
        key: `gift-${g.id}`,
        title: `Gift to redeem: ${g.couponHeadline || 'a coupon'}`,
        detail: 'Apply this code at checkout.',
        code: g.couponCode,
      });
    } else {
      lines.push({ key: `gift-${g.id}`, title: 'Gift to redeem', detail: g.prizeText });
    }
  }
  return lines;
}

/** What the small pill says. */
export function reminderPillText(lines: ReminderLine[]): string {
  if (lines.length === 0) return '';
  if (lines.length === 1) return lines[0].key === 'points' ? lines[0].title : 'You have a gift to redeem';
  return `${lines.length} rewards to redeem`;
}

// ---- Device storage (browser only) ----

export function readGiftPrizes(nowMs = Date.now()): SavedGiftPrize[] {
  try {
    return cleanGiftPrizes(JSON.parse(localStorage.getItem(GIFT_PRIZES_KEY) || '[]'), nowMs);
  } catch {
    return [];
  }
}

function write(list: SavedGiftPrize[]) {
  try {
    if (list.length) localStorage.setItem(GIFT_PRIZES_KEY, JSON.stringify(list));
    else localStorage.removeItem(GIFT_PRIZES_KEY);
    window.dispatchEvent(new Event(GIFT_PRIZES_EVENT));
  } catch {
    /* private mode: nothing to remember */
  }
}

export function rememberGiftPrize(card: Pick<GiftScratchCard, 'id' | 'prizeType' | 'couponCode' | 'couponHeadline' | 'prizeText'>) {
  write(addGiftPrize(readGiftPrizes(), card, Date.now()));
}

export function forgetGiftPrize(id: string) {
  write(readGiftPrizes().filter((g) => g.id !== id));
}

/** A paid order used this coupon code: the gift is redeemed. */
export function forgetGiftPrizeCode(code: string | null | undefined) {
  const c = (code || '').trim().toUpperCase();
  if (!c) return;
  const list = readGiftPrizes();
  const next = list.filter((g) => g.prizeType !== 'coupon' || g.couponCode.trim().toUpperCase() !== c);
  if (next.length !== list.length) write(next);
}
