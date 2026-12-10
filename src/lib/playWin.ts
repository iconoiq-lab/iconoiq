/**
 * Play & Win rules (spin the wheel, slot machine, scratch), shared by the
 * storefront and api/notify-order.ts. Pure and dependency-free.
 *
 * A signed-in customer gets a few free games every day (freePerDay, India
 * date), and every online-paid order gives one more. The server draws the
 * prize (loyalty points, or a personal discount code for the next order) and
 * the game animation lands on that answer. Design: docs/superpowers/specs/2026-12-04-play-and-win-design.md
 *
 * The block between the play-core markers is copied verbatim into
 * api/notify-order.ts by `npm run sync:rewards`; tests/rewards-parity.test.ts
 * fails if it drifts.
 */

// >>> play-core
type PlayGame = 'wheel' | 'slot' | 'scratch';

interface PlayPrize {
  /** What the wheel and the prize card say: "10% OFF". Empty = made from the numbers. */
  label: string;
  /**
   * percent / flat: a one-use discount code. points: loyalty points added to the Rewards wallet at once.
   * gift: a real item (a silver coin): the winner claims it with an address, an admin approves and ships it.
   */
  type: 'percent' | 'flat' | 'points' | 'gift';
  /** Percent 1-90, rupees off, points, or how many of the gift (1). */
  value: number;
  /** Rupees the next cart must reach (0 = any). */
  minOrder: number;
  /** Rupee cap for a percent prize (0 = no cap). */
  maxDiscount: number;
  /** Days the won code stays valid (gift: days to claim it). */
  validDays: number;
  /** Relative chance: a higher weight comes up more often. */
  weight: number;
}

interface PlayWinSettings {
  enabled: boolean;
  /** Rupees paid online at or above which an order gives a chance. */
  minOrder: number;
  /** Days after the order the chance can still be played. */
  playDays: number;
  /** Free games every signed-in customer gets each day (India date). 0 = only orders give games. */
  freePerDay: number;
  games: Record<PlayGame, boolean>;
  prizes: PlayPrize[];
  /** Weight of "better luck next time". */
  noWinWeight: number;
  /**
   * Slot machine (client ask 2026-12-10): it gives only products, never points
   * or codes. Three of the same product in a row wins that product, shipped free.
   * Percent of slot games that win (0-50, one decimal).
   */
  slotWinPercent: number;
  /** Products at or above this price (rupees) are the rare ones. */
  slotCostlyAbove: number;
  /** Percent of slot wins that may be a rare product (0-100, one decimal). */
  slotCostlyPercent: number;
  /** Days the winner has to claim a won product. */
  slotClaimDays: number;
}

/** A product the slot machine can land on (from the storefront catalog). */
interface SlotProduct {
  id: string;
  name: string;
  /** Selling price in rupees. */
  price: number;
  image: string;
}

const PLAY_GAMES: PlayGame[] = ['wheel', 'slot', 'scratch'];
const PLAY_MAX_PRIZES = 8;

// TODO(client): starting values until the client sets her own in Admin > Commerce settings > Play & Win.
const DEFAULT_PLAY_SETTINGS: PlayWinSettings = {
  enabled: false,
  minOrder: 0,
  playDays: 7,
  freePerDay: 2,
  games: { wheel: true, slot: true, scratch: true },
  prizes: [
    { label: '', type: 'points', value: 10, minOrder: 0, maxDiscount: 0, validDays: 30, weight: 35 },
    { label: '', type: 'percent', value: 5, minOrder: 499, maxDiscount: 100, validDays: 30, weight: 25 },
    { label: '', type: 'percent', value: 10, minOrder: 799, maxDiscount: 200, validDays: 30, weight: 12 },
    { label: '₹100 GIFT', type: 'flat', value: 100, minOrder: 999, maxDiscount: 0, validDays: 30, weight: 8 },
  ],
  noWinWeight: 20,
  slotWinPercent: 3,
  slotCostlyAbove: 1500,
  slotCostlyPercent: 1,
  slotClaimDays: 15,
};

function normalisePlaySettings(raw: Partial<PlayWinSettings> | null | undefined): PlayWinSettings {
  const whole = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };
  const tenth = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback;
  };
  const d = DEFAULT_PLAY_SETTINGS;
  const rows: unknown[] = Array.isArray(raw?.prizes) ? (raw!.prizes as unknown[]) : d.prizes;
  const prizes: PlayPrize[] = [];
  for (const row of rows) {
    const r = (row || {}) as Partial<PlayPrize>;
    const type = r.type === 'flat' || r.type === 'points' || r.type === 'gift' ? r.type : 'percent';
    const value = type === 'gift' ? 1 : whole(r.value, 0, 0, type === 'percent' ? 90 : type === 'points' ? 10_000 : 100_000);
    if (value < 1) continue;
    prizes.push({
      label: typeof r.label === 'string' ? r.label.trim().slice(0, 24) : '',
      type,
      value,
      minOrder: type === 'points' || type === 'gift' ? 0 : whole(r.minOrder, 0, 0, 1_000_000),
      maxDiscount: type === 'percent' ? whole(r.maxDiscount, 0, 0, 100_000) : 0,
      validDays: whole(r.validDays, 30, 1, 365),
      weight: whole(r.weight, 0, 0, 1_000),
    });
    if (prizes.length === PLAY_MAX_PRIZES) break;
  }
  const g = (raw?.games || {}) as Partial<Record<PlayGame, unknown>>;
  const games = {
    wheel: g.wheel !== false,
    slot: g.slot !== false,
    scratch: g.scratch !== false,
  };
  if (!games.wheel && !games.slot && !games.scratch) games.wheel = true;
  return {
    enabled: raw?.enabled === true,
    minOrder: whole(raw?.minOrder, d.minOrder, 0, 1_000_000),
    playDays: whole(raw?.playDays, d.playDays, 1, 90),
    freePerDay: whole(raw?.freePerDay, d.freePerDay, 0, 10),
    games,
    prizes,
    noWinWeight: whole(raw?.noWinWeight, d.noWinWeight, 0, 1_000),
    slotWinPercent: tenth(raw?.slotWinPercent, d.slotWinPercent, 0, 50),
    slotCostlyAbove: whole(raw?.slotCostlyAbove, d.slotCostlyAbove, 0, 10_000_000),
    slotCostlyPercent: tenth(raw?.slotCostlyPercent, d.slotCostlyPercent, 0, 100),
    slotClaimDays: whole(raw?.slotClaimDays, d.slotClaimDays, 1, 365),
  };
}

function playTotalWeight(s: PlayWinSettings): number {
  return s.prizes.reduce((sum, p) => sum + p.weight, 0) + s.noWinWeight;
}

/**
 * The index of the prize a roll wins, or -1 for "better luck next time".
 * `roll` is a whole number in [0, playTotalWeight(s)); anything else is -1.
 */
function drawPlayPrize(s: PlayWinSettings, roll: number): number {
  let r = Math.floor(roll);
  if (!(r >= 0) || r >= playTotalWeight(s)) return -1;
  for (let i = 0; i < s.prizes.length; i++) {
    if (r < s.prizes[i].weight) return i;
    r -= s.prizes[i].weight;
  }
  return -1;
}

/**
 * The product a slot game wins, as an index into `products`, or -1 for no win.
 * `roll(n)` returns a whole number in [0, n). First a win roll (per thousand),
 * then whether this win may be a rare product (price at or above
 * slotCostlyAbove), then which product. Only products that are in stock and
 * have a photo should be passed in. No ordinary product: no win.
 */
function drawSlotProduct(s: PlayWinSettings, products: SlotProduct[], roll: (n: number) => number): number {
  if (!products.length) return -1;
  if (!(Math.floor(roll(1000)) < Math.round(s.slotWinPercent * 10))) return -1;
  const costly = Math.floor(roll(1000)) < Math.round(s.slotCostlyPercent * 10);
  const pool: number[] = [];
  products.forEach((p, i) => {
    if ((p.price >= s.slotCostlyAbove) === costly) pool.push(i);
  });
  if (!pool.length) {
    if (!costly) return -1;
    products.forEach((p, i) => p.price < s.slotCostlyAbove && pool.push(i));
    if (!pool.length) return -1;
  }
  const k = Math.floor(roll(pool.length));
  return k >= 0 && k < pool.length ? pool[k] : -1;
}

/** "Claim it within N days…" for a product won on the slot machine. */
function slotPrizeTerms(s: PlayWinSettings): string {
  return `Claim it within ${s.slotClaimDays} day${s.slotClaimDays === 1 ? '' : 's'}: tell us where to send it, and we deliver it free.`;
}

/** "10% OFF", "₹100 OFF", "20 POINTS", or the admin's own label. */
function playPrizeLabel(p: PlayPrize): string {
  if (p.label) return p.label;
  if (p.type === 'points') return `${p.value} POINTS`;
  if (p.type === 'gift') return 'FREE GIFT';
  return p.type === 'percent' ? `${p.value}% OFF` : `₹${p.value} OFF`;
}

/** "On orders above ₹499 · up to ₹100 off". */
function playPrizeTerms(p: PlayPrize): string {
  if (p.type === 'points') return `${p.value} points added to your Rewards wallet. Use them on your next order.`;
  if (p.type === 'gift') return `Claim it within ${p.validDays} day${p.validDays === 1 ? '' : 's'}: tell us where to send it, and we deliver it free.`;
  const parts: string[] = [];
  parts.push(p.minOrder > 0 ? `On orders of ₹${p.minOrder} or more` : 'On any order');
  if (p.type === 'percent' && p.maxDiscount > 0) parts.push(`up to ₹${p.maxDiscount} off`);
  parts.push(`valid ${p.validDays} day${p.validDays === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

/**
 * Whether an order gives a chance now. Paid online, not ended, not
 * dealer-priced, at or above the minimum, placed after the switch was last
 * turned on (a few minutes of clock skew allowed) and within playDays.
 */
function playChanceOpen(i: {
  s: PlayWinSettings;
  status: string;
  paid: boolean;
  dealer: boolean;
  amountRupees: number;
  orderedAtMs: number;
  enabledAtMs: number;
  nowMs: number;
}): boolean {
  if (!i.s.enabled || !i.paid || i.dealer) return false;
  if (['cancelled', 'returned', 'refunded'].includes(i.status)) return false;
  if (!(i.amountRupees >= i.s.minOrder)) return false;
  if (!(i.orderedAtMs > 0) || i.orderedAtMs < (i.enabledAtMs || 0) - 15 * 60_000) return false;
  return i.nowMs <= i.orderedAtMs + i.s.playDays * 86_400_000;
}

/** The India (IST) date of a moment as YYYYMMDD: free games reset at midnight in India. */
function playDayKey(nowMs: number): string {
  const d = new Date(nowMs + 330 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** Ids of one day's free games: free-YYYYMMDD-1 … free-YYYYMMDD-n. */
function freePlayIds(dayKey: string, perDay: number): string[] {
  return Array.from({ length: Math.max(0, Math.floor(perDay)) }, (_, i) => `free-${dayKey}-${i + 1}`);
}

/** Where a won gift goes. */
interface PlayGiftAddress {
  name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
}

/** A checked, trimmed delivery address for a gift claim, or the first problem in words. */
function checkGiftAddress(raw: unknown): { ok: true; address: PlayGiftAddress } | { ok: false; error: string } {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = (k: string, max: number) => (typeof a[k] === 'string' ? (a[k] as string).replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const address: PlayGiftAddress = {
    name: t('name', 60),
    phone: t('phone', 20).replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''),
    line1: t('line1', 120),
    line2: t('line2', 120),
    city: t('city', 60),
    state: t('state', 60),
    pincode: t('pincode', 10).replace(/\s/g, ''),
  };
  if (address.name.length < 2) return { ok: false, error: 'Enter your name.' };
  if (!/^[6-9]\d{9}$/.test(address.phone)) return { ok: false, error: 'Enter a 10-digit mobile number.' };
  if (address.line1.length < 5) return { ok: false, error: 'Enter your house and street.' };
  if (address.city.length < 2) return { ok: false, error: 'Enter your city or town.' };
  if (address.state.length < 2) return { ok: false, error: 'Enter your state.' };
  if (!/^[1-9]\d{5}$/.test(address.pincode)) return { ok: false, error: 'Enter a 6-digit PIN code.' };
  return { ok: true, address };
}

const PLAY_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** "WIN-7KQ2X9" from 6 random whole numbers (any size; only the low bits are used). */
function playCouponCode(rand: number[]): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += PLAY_CODE_CHARS[Math.abs(Math.floor(rand[i] || 0)) % PLAY_CODE_CHARS.length];
  return `WIN-${out}`;
}
// <<< play-core

/** A gift's journey: won → claimed (address sent) → approved → shipped, or rejected. */
type PlayGiftStatus = 'unclaimed' | 'claimed' | 'approved' | 'shipped' | 'rejected';

/** A played game as the browser shows it (users/{uid}/playWins/{rzp | free-YYYYMMDD-n}). */
interface PlayResult {
  orderId: string;
  orderNumber: string;
  game: PlayGame;
  won: boolean;
  /** Index into the prize list at the time it was played (-1 = no win). */
  prizeIndex: number;
  /** '' for no win. A points prize has no code: the points are already in the Rewards wallet. */
  prizeType: PlayPrize['type'] | '';
  points: number;
  /** Gift prizes only: where the claim stands ('' for other prizes). */
  giftStatus: PlayGiftStatus | '';
  /** The admin's reason when a gift claim was rejected. */
  giftNote?: string;
  label: string;
  terms: string;
  couponCode: string;
  expiresAtMs: number;
  playedAtMs: number;
  /** Slot machine wins: the product won and its photo ('' otherwise). */
  productId?: string;
  productImage?: string;
}

/** What a wheel shows: the prizes with a non-zero chance, then "Try again" when it can come up. */
function wheelSegments(s: PlayWinSettings): { label: string; prizeIndex: number }[] {
  const segs = s.prizes.map((p, i) => ({ label: playPrizeLabel(p), prizeIndex: i, w: p.weight })).filter((x) => x.w > 0);
  const out = segs.map(({ label, prizeIndex }) => ({ label, prizeIndex }));
  if (s.noWinWeight > 0 || out.length === 0) out.push({ label: 'Try again', prizeIndex: -1 });
  // A wheel looks thin with fewer than 6 slices: repeat the list.
  const full = [...out];
  while (full.length < 6) full.push(...out);
  return full.slice(0, Math.max(6, out.length));
}

/** The slice the wheel should stop on for a result, picking among repeats by `pick`. */
function wheelStopIndex(segs: { prizeIndex: number }[], prizeIndex: number, pick = 0): number {
  const hits = segs.map((s, i) => (s.prizeIndex === prizeIndex ? i : -1)).filter((i) => i >= 0);
  if (hits.length === 0) return 0;
  return hits[Math.abs(Math.floor(pick)) % hits.length];
}

export type { PlayGame, PlayPrize, PlayWinSettings, SlotProduct, PlayResult, PlayGiftAddress, PlayGiftStatus };
export {
  PLAY_GAMES,
  PLAY_MAX_PRIZES,
  DEFAULT_PLAY_SETTINGS,
  normalisePlaySettings,
  playTotalWeight,
  drawPlayPrize,
  drawSlotProduct,
  slotPrizeTerms,
  playPrizeLabel,
  playPrizeTerms,
  playChanceOpen,
  playCouponCode,
  playDayKey,
  freePlayIds,
  checkGiftAddress,
  wheelSegments,
  wheelStopIndex,
};
