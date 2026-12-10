import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '@/config/firebase';
import {
  DEFAULT_PLAY_SETTINGS,
  freePlayIds,
  normalisePlaySettings,
  playDayKey,
  playChanceOpen,
  type PlayGame,
  type PlayGiftAddress,
  type PlayGiftStatus,
  type PlayResult,
  type PlayWinSettings,
} from '@/lib/playWin';
import { rewardsAction } from '@/services/rewardsService';
import type { Order } from '@/services/orderService';

/**
 * Play & Win, browser side. Results (users/{uid}/playWins/{rzp | free-YYYYMMDD-n}) are
 * read-only for customers (firestore.rules): api/notify-order.ts action
 * `play-win` draws the prize and writes the result and the won coupon.
 */

const GIFT_STATES: PlayGiftStatus[] = ['unclaimed', 'claimed', 'approved', 'shipped', 'rejected'];
const millis = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' ? v : 0);
const settingsRef = () => doc(db, 'siteSettings', 'playWin');
const playsRef = (uid: string) => collection(db, 'users', uid, 'playWins');

export const toPlayResult = (id: string, d: Record<string, unknown>): PlayResult => ({
  orderId: id,
  orderNumber: String(d.orderNumber || id),
  game: d.game === 'slot' || d.game === 'scratch' ? d.game : 'wheel',
  won: d.won === true,
  prizeIndex: typeof d.prizeIndex === 'number' ? d.prizeIndex : -1,
  prizeType:
    d.prizeType === 'points' || d.prizeType === 'flat' || d.prizeType === 'percent' || d.prizeType === 'gift'
      ? d.prizeType
      : d.won === true
        ? 'percent'
        : '',
  points: typeof d.points === 'number' ? d.points : 0,
  giftNote: typeof d.giftNote === 'string' ? d.giftNote.slice(0, 200) : '',
  giftStatus: GIFT_STATES.includes(d.giftStatus as PlayGiftStatus) ? (d.giftStatus as PlayGiftStatus) : '',
  label: String(d.label || ''),
  terms: String(d.terms || ''),
  couponCode: String(d.couponCode || ''),
  expiresAtMs: millis(d.expiresAt),
  playedAtMs: millis(d.playedAt),
  productId: typeof d.productId === 'string' ? d.productId : '',
  productImage: typeof d.productImage === 'string' ? d.productImage : '',
});

export interface PlaySettingsLive {
  settings: PlayWinSettings;
  enabledAtMs: number;
}

/** The shop's settings, live. A failed read gives the defaults, which are off. */
export const subscribePlaySettings = (cb: (s: PlaySettingsLive) => void) =>
  onSnapshot(
    settingsRef(),
    (snap) => {
      const raw = snap.exists() ? snap.data() : null;
      cb({ settings: normalisePlaySettings(raw as Partial<PlayWinSettings> | null), enabledAtMs: millis(raw?.enabledAt) });
    },
    () => cb({ settings: DEFAULT_PLAY_SETTINGS, enabledAtMs: 0 }),
  );

/** Throws when the settings cannot be read, so the admin form never mistakes defaults for saved values. */
export const getPlaySettings = async (): Promise<PlayWinSettings> => {
  const snap = await getDoc(settingsRef());
  return normalisePlaySettings(snap.exists() ? (snap.data() as Partial<PlayWinSettings>) : null);
};

/** Save the settings. Turning the switch on stamps enabledAt: orders placed before it give no chance. */
export const savePlaySettings = (s: PlayWinSettings) => {
  const next = normalisePlaySettings(s);
  return runTransaction(db, async (tx) => {
    const wasOn = (await tx.get(settingsRef())).data()?.enabled === true;
    tx.set(
      settingsRef(),
      { ...next, ...(next.enabled && !wasOn ? { enabledAt: serverTimestamp() } : {}), updatedAt: serverTimestamp() },
      { merge: true },
    );
  });
};

/** Every played chance of one customer, live. */
export const subscribePlayResults = (uid: string, cb: (r: PlayResult[]) => void, onError: (e: Error) => void) =>
  onSnapshot(playsRef(uid), (snap) => cb(snap.docs.map((d) => toPlayResult(d.id, d.data()))), onError);

/**
 * Orders that look like they still have a chance. A guess from the order
 * document (the server decides with the payment record): paid online, not a
 * dealer order, not played yet.
 */
export function openChances(orders: Order[], played: Set<string>, live: PlaySettingsLive, nowMs: number): Order[] {
  return orders.filter(
    (o) =>
      !played.has(o.id) &&
      playChanceOpen({
        s: live.settings,
        status: o.status,
        paid: o.paymentStatus === 'paid' && !/cod|cash/i.test(o.paymentMethod || ''),
        dealer: o.pricing === 'dealer',
        amountRupees: Number(o.total) || 0,
        orderedAtMs: millis(o.createdAt),
        enabledAtMs: live.enabledAtMs,
        nowMs,
      }),
  );
}

/** Free games left today (India date): freePerDay minus today's free games already played. */
export function freeGamesLeft(results: PlayResult[], live: PlaySettingsLive, nowMs: number): number {
  const s = live.settings;
  if (!s.enabled || s.freePerDay < 1) return 0;
  const today = new Set(freePlayIds(playDayKey(nowMs), s.freePerDay));
  return Math.max(0, s.freePerDay - results.filter((r) => today.has(r.orderId)).length);
}

export type PlayReply =
  | { ok: true; result: PlayResult }
  | { ok: false; reason: 'no_chance' | 'daily_limit' | 'missing' | 'network'; detail?: string };

/**
 * Play a game: `orderId` is an order's Razorpay id, or 'free' for one of
 * today's free games (then `nonce` makes a retry return the same result
 * instead of using up another game). The server draws. Never throws.
 */
export async function requestPlay(orderId: string, game: PlayGame, nonce?: string): Promise<PlayReply> {
  const r = await rewardsAction({ action: 'play-win', orderId, game, ...(nonce ? { nonce } : {}) });
  if (r.ok) {
    const d = r.data as Record<string, unknown>;
    return {
      ok: true,
      result: toPlayResult(String(d.playId || orderId), {
        ...d,
        game: d.game ?? game,
        playedAt: Date.now(),
        expiresAt: Number(d.expiresAtMs) || 0,
      }),
    };
  }
  if (r.status === 409 && r.data?.error === 'daily_limit') return { ok: false, reason: 'daily_limit' };
  if (r.status === 409) return { ok: false, reason: 'no_chance' };
  if (r.status === 404) return { ok: false, reason: 'missing' };
  return { ok: false, reason: 'network', detail: r.detail };
}

/** The winner sends where to deliver a won gift. Never throws; `error` is a sentence to show. */
export async function claimGift(playId: string, address: PlayGiftAddress): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await rewardsAction({ action: 'play-gift-claim', orderId: playId, address });
  if (r.ok) return { ok: true };
  const e = String(r.data?.error || '');
  if (e === 'already_claimed') return { ok: false, error: 'This gift was already claimed.' };
  if (e === 'claim_expired') return { ok: false, error: 'The time to claim this gift has ended.' };
  if (e === 'gift_not_found') return { ok: false, error: 'We could not find this gift.' };
  if (r.status === 400 && e) return { ok: false, error: e };
  return { ok: false, error: 'Could not send your claim. Check your internet and try again.' };
}

/** A gift claim as the admin sees it (playGiftClaims/<uid>_<playId>). */
export interface PlayGiftClaim {
  id: string;
  uid: string;
  label: string;
  /** Slot machine wins: the product to send. */
  productId: string;
  productImage: string;
  orderNumber: string;
  address: PlayGiftAddress;
  status: PlayGiftStatus;
  claimedAtMs: number;
  note: string;
  reason: string;
}

/** Admin: the latest 100 gift claims, newest first. */
export const subscribeGiftClaims = (cb: (rows: PlayGiftClaim[]) => void, onError: () => void) =>
  onSnapshot(
    query(collection(db, 'playGiftClaims'), orderBy('claimedAt', 'desc'), limit(100)),
    (snap) =>
      cb(
        snap.docs.map((x) => {
          const d = x.data();
          return {
            id: x.id,
            uid: String(d.uid || ''),
            label: String(d.label || 'Gift'),
            productId: String(d.productId || ''),
            productImage: String(d.productImage || ''),
            orderNumber: String(d.orderNumber || ''),
            address: (d.address || {}) as PlayGiftAddress,
            status: GIFT_STATES.includes(d.status) ? d.status : 'claimed',
            claimedAtMs: millis(d.claimedAt),
            note: String(d.note || ''),
            reason: String(d.reason || ''),
          };
        }),
      ),
    onError,
  );

/** Admin: approve, mark shipped or reject a claim. Never throws. */
export async function reviewGift(
  claimId: string,
  decision: 'approve' | 'shipped' | 'reject',
  note = '',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await rewardsAction({ action: 'play-gift-review', orderId: claimId, decision, note });
  return r.ok ? { ok: true } : { ok: false, error: String(r.data?.error || r.detail || 'Could not save. Try again.') };
}
