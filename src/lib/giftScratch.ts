/**
 * Gift scratch cards: a card an admin makes in Admin > Commerce settings >
 * Scratch & Win and sends as a link on WhatsApp. Anyone with the link opens
 * /scratch/<id>, scratches it (no login) and sees the prize: a store coupon
 * code or a custom line. Not the Scratch & Win cards earned after orders.
 *
 * Firestore `giftScratchCards/<id>`: the long random id is the secret, so
 * anyone may read one card but only admins can list them. The public may set
 * `scratchedAt` once (firestore.rules). Pure helpers here, no Firebase, so
 * tests/giftScratch.test.ts can run them in Node.
 */

export type GiftPrizeType = 'coupon' | 'text';
export type GiftStatus = 'active' | 'disabled';

export interface GiftScratchCard {
  id: string;
  recipientName: string;
  prizeType: GiftPrizeType;
  /** Coupon prize: the code, and its headline and small print as they were when the card was made. */
  couponCode: string;
  couponHeadline: string;
  couponTerms: string;
  /** Custom prize: "Free gift on your next visit". */
  prizeText: string;
  /** Optional note shown above the card. */
  message: string;
  status: GiftStatus;
  createdBy: string;
  createdAtMs: number;
  /** 0 until the card is scratched. */
  scratchedAtMs: number;
}

export const GIFT_LIMITS = { name: 60, prizeText: 80, message: 200, code: 40, headline: 40, terms: 160 } as const;

/** Length of a card id. 24 characters from 62 letters and digits is about 143 bits: not guessable. */
export const GIFT_ID_LENGTH = 24;
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const GIFT_ID_RE = /^[A-Za-z0-9]{20,64}$/;

/** A new random card id. `bytes` is for tests; the browser's crypto is used otherwise. */
export function newGiftCardId(bytes?: Uint8Array): string {
  const out: string[] = [];
  // Rejection sampling: 248 is the largest multiple of 62 under 256, so every character is equally likely.
  while (out.length < GIFT_ID_LENGTH) {
    const pool = bytes ?? crypto.getRandomValues(new Uint8Array(GIFT_ID_LENGTH * 2));
    for (const b of pool) {
      if (b < 248) out.push(ID_CHARS[b % 62]);
      if (out.length === GIFT_ID_LENGTH) break;
    }
    if (bytes) break;
  }
  return out.join('');
}

/** "https://www.iconoiq.com/scratch/<id>". */
export function giftCardLink(id: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/scratch/${id}`;
}

/**
 * The number wa.me wants: digits only, with the country code. A 10-digit
 * Indian mobile gets 91 in front; a leading 0 is dropped. Empty input gives
 * '' (share without a number: WhatsApp asks whom to send to). null = not a
 * phone number.
 */
export function waPhone(input: string): string | null {
  const raw = input.trim();
  if (!raw) return '';
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

/** The WhatsApp message that carries the link. */
export function giftShareText(card: Pick<GiftScratchCard, 'recipientName'>, link: string, storeName: string): string {
  const name = card.recipientName.trim();
  return [
    `${name ? `Hi ${name}! ` : 'Hi! '}${storeName} has sent you a scratch card 🎁`,
    'Open the link, scratch the card and see your prize:',
    link,
  ].join('\n');
}

/** wa.me link: to one number when given, otherwise WhatsApp's contact picker. */
export function whatsappShareUrl(text: string, phone = ''): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

/** What the card shows: the prize in a few words, for the admin list and screen readers. */
export function giftPrizeSummary(card: Pick<GiftScratchCard, 'prizeType' | 'couponCode' | 'couponHeadline' | 'prizeText'>): string {
  if (card.prizeType === 'coupon') return `${card.couponHeadline || 'Coupon'} with code ${card.couponCode}`;
  return card.prizeText;
}

export type GiftCardView = 'new' | 'scratched' | 'off';

export function giftCardView(card: Pick<GiftScratchCard, 'status' | 'scratchedAtMs'>): GiftCardView {
  if (card.status !== 'active') return 'off';
  return card.scratchedAtMs > 0 ? 'scratched' : 'new';
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ms = (v: unknown): number => {
  if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: unknown }).toMillis === 'function') {
    return (v as { toMillis: () => number }).toMillis();
  }
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/**
 * A stored card, read safely. Returns null when it cannot be shown: no prize,
 * or an unknown prize type (an old or hand-edited document).
 */
export function readGiftCard(id: string, data: Record<string, unknown> | null | undefined): GiftScratchCard | null {
  if (!data) return null;
  const prizeType = data.prizeType === 'coupon' || data.prizeType === 'text' ? data.prizeType : null;
  if (!prizeType) return null;
  const card: GiftScratchCard = {
    id,
    recipientName: str(data.recipientName, GIFT_LIMITS.name),
    prizeType,
    couponCode: str(data.couponCode, GIFT_LIMITS.code).toUpperCase(),
    couponHeadline: str(data.couponHeadline, GIFT_LIMITS.headline),
    couponTerms: str(data.couponTerms, GIFT_LIMITS.terms),
    prizeText: str(data.prizeText, GIFT_LIMITS.prizeText),
    message: str(data.message, GIFT_LIMITS.message),
    status: data.status === 'active' ? 'active' : 'disabled',
    createdBy: str(data.createdBy, 128),
    createdAtMs: ms(data.createdAt),
    scratchedAtMs: ms(data.scratchedAt),
  };
  if (prizeType === 'coupon' && !card.couponCode) return null;
  if (prizeType === 'text' && !card.prizeText) return null;
  return card;
}

export interface GiftCardDraft {
  recipientName: string;
  prizeType: GiftPrizeType;
  couponCode: string;
  couponHeadline: string;
  couponTerms: string;
  prizeText: string;
  message: string;
}

/** The fields written on create, trimmed and capped; the error to show when the draft has no prize. */
export function cleanGiftDraft(d: GiftCardDraft): { ok: true; data: GiftCardDraft } | { ok: false; error: string } {
  const data: GiftCardDraft = {
    recipientName: d.recipientName.trim().slice(0, GIFT_LIMITS.name),
    prizeType: d.prizeType,
    couponCode: d.prizeType === 'coupon' ? d.couponCode.trim().toUpperCase().slice(0, GIFT_LIMITS.code) : '',
    couponHeadline: d.prizeType === 'coupon' ? d.couponHeadline.trim().slice(0, GIFT_LIMITS.headline) : '',
    couponTerms: d.prizeType === 'coupon' ? d.couponTerms.trim().slice(0, GIFT_LIMITS.terms) : '',
    prizeText: d.prizeType === 'text' ? d.prizeText.trim().slice(0, GIFT_LIMITS.prizeText) : '',
    message: d.message.trim().slice(0, GIFT_LIMITS.message),
  };
  if (data.prizeType === 'coupon' && !data.couponCode) return { ok: false, error: 'Choose a coupon for the prize.' };
  if (data.prizeType === 'text' && !data.prizeText) return { ok: false, error: 'Write the prize, for example "Free gift on your next visit".' };
  return { ok: true, data };
}
