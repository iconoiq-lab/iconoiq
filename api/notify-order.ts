/**
 * Vercel serverless function — order-scoped FCM push notifications.
 *
 * Endpoint:  POST /api/notify-order
 *            (also { action: 'reconcile-rewards', orderId } - see reconcileRewards,
 *             { action: 'release-holds', razorpayOrderId? } - see releaseHolds,
 *             and { action: 'scratch-card', orderId } - see scratchCard;
 *             { action: 'guru', op, ... } - see guruPortal;
 *             they live here because the Hobby plan allows only 12 functions)
 * Auth:      Authorization: Bearer <Firebase ID token>
 * Body:
 *   {
 *     "orderId":  "abc123",                    // required (Firestore order doc id)
 *     "audience": "customer" | "admins" | "delivery",
 *     "title":    "Order update",
 *     "body":     "Your order is now packed",
 *     "url":      "/account/orders/abc123",    // optional click target
 *     "data":     { "key": "value" }           // optional extra payload
 *   }
 *
 * Authorization rules (server-enforced):
 *   The caller must be one of:
 *     - the order's userId (customer)
 *     - a user with role 'admin'
 *     - the order's assigned delivery partner (delivery_partner_id / delivery_boy_id)
 *
 * Recipient resolution:
 *   - audience='customer': order.userId
 *   - audience='admins'  : every user where role == 'admin'
 *   - audience='delivery': order.delivery_partner_id || order.delivery_boy_id
 *
 * Required env vars (Vercel):
 *   FIREBASE_ADMIN_SDK_BASE64
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import admin from 'firebase-admin';
import { createHash, randomInt } from 'node:crypto';

function initAdmin() {
  if (admin.apps.length) return admin.app();
  const b64 = process.env.FIREBASE_ADMIN_SDK_BASE64;
  if (!b64) throw new Error('FIREBASE_ADMIN_SDK_BASE64 env var is missing');
  let svc: admin.ServiceAccount;
  try {
    svc = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    throw new Error('FIREBASE_ADMIN_SDK_BASE64 is not valid base64-encoded JSON');
  }
  return admin.initializeApp({ credential: admin.credential.cert(svc) });
}


// ── Rewards reconcile (loyalty points + wallet cashback) ──────────────────────
// The block below is a verbatim copy of src/lib/rewards.ts (api/ files import
// nothing from src/). tests/rewards-parity.test.ts fails if it drifts.

// >>> rewards-core
type RewardCurrency = 'points' | 'cashback';
type RewardKind = 'earn' | 'spend' | 'refund' | 'adjust';

interface LoyaltyTier {
  name: string;
  /** Rupees paid online on delivered orders from which the tier starts. */
  minSpend: number;
  /** Points multiplier for orders delivered while the customer is in this tier. */
  multiplier: number;
}

interface RewardSettings {
  enabled: boolean;
  /** Points earned per ₹100 paid for products. */
  pointsPer100: number;
  /** Rupee value of one point. */
  pointValue: number;
  /** Days after delivery before earned points can be spent (the return window). */
  unlockDays: number;
  /** Share of the product amount (after coupon) that points may cover, in percent. */
  maxPointsPercent: number;
  /** Exactly 4, sorted by minSpend; the first starts at ₹0. */
  tiers: LoyaltyTier[];
}

// TODO(client): tier names, thresholds and multipliers.
const DEFAULT_TIERS: LoyaltyTier[] = [
  { name: 'Silver', minSpend: 0, multiplier: 1 },
  { name: 'Gold', minSpend: 5000, multiplier: 1.25 },
  { name: 'Platinum', minSpend: 15000, multiplier: 1.5 },
  { name: 'Premium', minSpend: 30000, multiplier: 2 },
];

// TODO(client): placeholder values until the client confirms them.
const DEFAULT_REWARD_SETTINGS: RewardSettings = {
  // Off until an admin turns rewards on (template default).
  enabled: false,
  pointsPer100: 1,
  pointValue: 1,
  unlockDays: 7,
  maxPointsPercent: 20,
  tiers: DEFAULT_TIERS,
};

interface LedgerLike {
  currency: RewardCurrency;
  amount: number;
  status: 'active' | 'void';
  kind: RewardKind;
  /** When earned points become spendable. Only earn entries wait; every other entry counts at once. */
  unlockAtMs: number;
  /** Earned points frozen while their order has a return open. */
  held?: boolean;
}

interface RewardBalances {
  points: { available: number; pending: number };
  cashback: { available: number; pending: number };
}

/** Four tiers: missing or bad values fall back to the defaults, the first starts at ₹0, sorted by minSpend. */
function normaliseTiers(raw: unknown): LoyaltyTier[] {
  const rows = Array.isArray(raw) ? raw : [];
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  const tiers = DEFAULT_TIERS.map((d, i) => {
    const r = (rows[i] && typeof rows[i] === 'object' ? rows[i] : {}) as Record<string, unknown>;
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 24) : d.name;
    const min = num(r.minSpend);
    const minSpend = i === 0 ? 0 : Number.isFinite(min) ? Math.round(Math.min(10_000_000, Math.max(0, min))) : d.minSpend;
    const m = num(r.multiplier);
    const multiplier = Number.isFinite(m) ? Math.round(Math.min(5, Math.max(1, m)) * 100) / 100 : d.multiplier;
    return { name, minSpend, multiplier };
  });
  return tiers.sort((a, b) => a.minSpend - b.minSpend);
}

function normaliseRewardSettings(raw: Partial<RewardSettings> | null | undefined): RewardSettings {
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const d = DEFAULT_REWARD_SETTINGS;
  return {
    enabled: raw?.enabled === undefined ? d.enabled : raw.enabled === true,
    pointsPer100: num(raw?.pointsPer100, d.pointsPer100, 0, 100),
    pointValue: num(raw?.pointValue, d.pointValue, 0, 100),
    unlockDays: num(raw?.unlockDays, d.unlockDays, 0, 365),
    maxPointsPercent: num(raw?.maxPointsPercent, d.maxPointsPercent, 0, 100),
    tiers: normaliseTiers((raw as { tiers?: unknown } | null | undefined)?.tiers),
  };
}

/**
 * Balances from ledger entries. Only earned points can be pending (until their
 * unlock date, or while their order has a return open). Spends, refunds and
 * adjustments count the moment they exist, so the browser and the server agree
 * whatever their clocks say.
 */
function summariseRewards(entries: LedgerLike[], nowMs: number): RewardBalances {
  const out: RewardBalances = {
    points: { available: 0, pending: 0 },
    cashback: { available: 0, pending: 0 },
  };
  for (const e of entries) {
    if (e.status !== 'active') continue;
    const bucket = out[e.currency];
    if (!bucket) continue;
    const amount = Number(e.amount) || 0;
    const waiting = e.kind === 'earn' && amount > 0 && (e.held === true || e.unlockAtMs > nowMs);
    if (waiting) bucket.pending += amount;
    else bucket.available += amount;
  }
  return out;
}

interface RedemptionInput {
  subtotal: number;
  couponDiscount: number;
  deliveryCharge: number;
  gstOnTop: number;
  balances: RewardBalances;
  settings: RewardSettings;
  usePoints: boolean;
  useCashback: boolean;
}

interface Redemption {
  points: number;
  pointsValue: number;
  cashback: number;
  /** Left to pay; redemptions never take it below ₹1 (Razorpay's minimum). */
  payable: number;
}

function computeRedemption(i: RedemptionInput): Redemption {
  const s = i.settings;
  const productsAfterCoupon = Math.max(0, i.subtotal - i.couponDiscount);
  let payable = Math.max(0, productsAfterCoupon + i.deliveryCharge + i.gstOnTop);
  let points = 0;
  let pointsValue = 0;
  let cashback = 0;
  if (s.enabled && i.usePoints && s.pointValue > 0) {
    const capRupees = Math.floor((productsAfterCoupon * s.maxPointsPercent) / 100);
    const rupees = Math.max(0, Math.min(capRupees, Math.floor(payable - 1)));
    const affordable = Math.floor(rupees / s.pointValue);
    points = Math.max(0, Math.min(Math.floor(i.balances.points.available), affordable));
    pointsValue = points * s.pointValue;
    payable -= pointsValue;
  }
  if (s.enabled && i.useCashback) {
    cashback = Math.max(0, Math.min(Math.floor(i.balances.cashback.available), Math.floor(payable - 1)));
    payable -= cashback;
  }
  return { points, pointsValue, cashback, payable };
}

interface EarnBaseInput {
  subtotal: number;
  couponDiscount: number;
  /** Rupee value of the points spent on the order. */
  pointsValue: number;
  cashback: number;
  /** The shop's GST settings when the order was priced. */
  gstEnabled: boolean;
  gstInclusive: boolean;
  gstRate: number;
}

/**
 * Rupees paid for products, which is what points are earned on: after the
 * coupon, points and cashback, without delivery, and without the GST that
 * GST-inclusive prices carry. Two decimals. Worked out by api/create-order.ts
 * and kept with the payment, so nothing the browser writes can change it.
 */
function earnBase(i: EarnBaseInput): number {
  const paid = Math.max(0, i.subtotal - i.couponDiscount - i.pointsValue - i.cashback);
  const rate = i.gstEnabled && i.gstInclusive && i.gstRate > 0 ? i.gstRate : 0;
  return Math.floor(((paid * 100) / (100 + rate)) * 100 + 1e-6) / 100;
}

/** Points earned on a base from earnBase, times the customer's tier multiplier (1 to 5, in hundredths). */
function pointsForBase(base: number, s: RewardSettings, multiplier = 1): number {
  if (!s.enabled || !(base > 0)) return 0;
  const hundredths = Math.round(Math.min(5, Math.max(1, Number(multiplier) || 1)) * 100);
  // Multiply before dividing, with a hair of tolerance: ₹820 at 15 per ₹100 is 123, not 122.
  return Math.max(0, Math.floor((base * s.pointsPer100 * hundredths) / 10_000 + 1e-9));
}

/** The customer's tier: the highest one whose minSpend they have reached. */
function tierIndexForSpend(spend: number, tiers: LoyaltyTier[]): number {
  let index = 0;
  for (let i = 0; i < tiers.length; i++) if (spend >= tiers[i].minSpend) index = i;
  return index;
}

interface TierSpendRow {
  /** The Razorpay order id (payments/<id>, orders/<id>). */
  id: string;
  amountPaise: number;
  /** A dealer-priced order (payments/<id>.dealer). */
  dealer?: boolean;
  /** orders/<id>.status now. */
  orderStatus: string;
}

/**
 * What tiers count: rupees paid online for delivered orders that were not
 * dealer-priced, from the server's payment records (never order.total, which
 * the browser writes). A returned or cancelled order drops out with its
 * status. excludeId leaves out the order being earned on.
 */
function tierSpend(rows: TierSpendRow[], excludeId = ''): number {
  let paise = 0;
  for (const r of rows) {
    if (r.id === excludeId || r.dealer === true || r.orderStatus !== 'delivered') continue;
    const p = Number(r.amountPaise);
    if (Number.isFinite(p) && p > 0) paise += Math.round(p);
  }
  return paise / 100;
}

/**
 * A cart in a canonical form (productId:quantity, merged and sorted) so what
 * was paid for can be compared with what was ordered. Stored as a SHA-256 hash.
 */
function cartKey(items: Array<{ productId?: string; quantity?: unknown }>): string {
  const qty = new Map<string, number>();
  for (const it of items || []) {
    const id = String(it?.productId || '');
    if (id) qty.set(id, (qty.get(id) || 0) + (Number(it?.quantity) || 0));
  }
  return [...qty.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, q]) => `${id}:${q}`)
    .join('|');
}
// <<< rewards-core

// ── Scratch & Win rules ───────────────────────────────────────────────────────
// The block below is a verbatim copy of src/lib/scratchWin.ts.
// >>> scratch-core
interface ScratchPrize {
  /** Loyalty points won. */
  points: number;
  /** Relative chance: a higher weight comes up more often. */
  weight: number;
}

interface ScratchWinSettings {
  enabled: boolean;
  /** Rupees paid online at or above which a delivered order gets a card. */
  minOrder: number;
  /** Days from delivery before an unscratched card expires. */
  expiryDays: number;
  prizes: ScratchPrize[];
  /** Weight of "better luck next time". */
  noWinWeight: number;
}

const SCRATCH_MAX_PRIZES = 10;

// TODO(client): placeholder values until the client confirms them (CLIENT.md).
const DEFAULT_SCRATCH_SETTINGS: ScratchWinSettings = {
  enabled: false,
  minOrder: 499,
  expiryDays: 30,
  prizes: [
    { points: 5, weight: 40 },
    { points: 10, weight: 35 },
    { points: 25, weight: 20 },
    { points: 50, weight: 5 },
  ],
  noWinWeight: 0,
};

function normaliseScratchSettings(raw: Partial<ScratchWinSettings> | null | undefined): ScratchWinSettings {
  const whole = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };
  const d = DEFAULT_SCRATCH_SETTINGS;
  const rows: unknown[] = Array.isArray(raw?.prizes) ? (raw!.prizes as unknown[]) : d.prizes;
  const prizes: ScratchPrize[] = [];
  for (const row of rows) {
    const r = (row || {}) as Partial<ScratchPrize>;
    const points = whole(r.points, 0, 0, 10_000);
    if (points < 1) continue;
    prizes.push({ points, weight: whole(r.weight, 0, 0, 1_000) });
    if (prizes.length === SCRATCH_MAX_PRIZES) break;
  }
  return {
    enabled: raw?.enabled === true,
    minOrder: whole(raw?.minOrder, d.minOrder, 0, 1_000_000),
    expiryDays: whole(raw?.expiryDays, d.expiryDays, 1, 365),
    prizes,
    noWinWeight: whole(raw?.noWinWeight, d.noWinWeight, 0, 1_000),
  };
}

function scratchTotalWeight(s: ScratchWinSettings): number {
  return s.prizes.reduce((sum, p) => sum + p.weight, 0) + s.noWinWeight;
}

/**
 * The points a roll wins; 0 is "better luck next time". `roll` is a whole
 * number in [0, scratchTotalWeight(s)); anything else wins nothing.
 */
function drawScratchPrize(s: ScratchWinSettings, roll: number): number {
  let r = Math.floor(roll);
  if (!(r >= 0) || r >= scratchTotalWeight(s)) return 0;
  for (const p of s.prizes) {
    if (r < p.weight) return p.points;
    r -= p.weight;
  }
  return 0;
}

interface ScratchTiming {
  /** The expiry clock's start: the order's delivery time, or now when that is unknown. */
  anchorMs: number;
  expiresAtMs: number;
}

/**
 * Whether an order should get its card now (null: no). Only delivered orders,
 * only while Scratch & Win and loyalty rewards are on, only at or above the
 * minimum paid online, never for an order delivered before the switch was
 * last turned on (no cards for orders delivered while it was off), and never
 * a card that would already have expired.
 */
function scratchCardEligible(i: {
  status: string;
  /** Rupees paid online for the order. */
  amountRupees: number;
  scratch: ScratchWinSettings;
  rewardsEnabled: boolean;
  /** order.deliveredAt in ms, 0 when unknown. */
  deliveredAtMs: number;
  /** When the switch was last turned on (siteSettings/scratchWin.enabledAt), 0 when unknown. */
  enabledAtMs?: number;
  nowMs: number;
}): ScratchTiming | null {
  if (i.status !== 'delivered' || !i.scratch.enabled || !i.rewardsEnabled) return null;
  if (!(i.amountRupees >= i.scratch.minOrder)) return null;
  const anchorMs = i.deliveredAtMs > 0 && i.deliveredAtMs <= i.nowMs ? i.deliveredAtMs : i.nowMs;
  // deliveredAt comes from a device clock and enabledAt from the server's: allow a few minutes either way.
  if (anchorMs < (i.enabledAtMs || 0) - 15 * 60_000) return null;
  const expiresAtMs = anchorMs + i.scratch.expiryDays * 86_400_000;
  return expiresAtMs > i.nowMs ? { anchorMs, expiresAtMs } : null;
}

interface ScratchCardState {
  status: 'new' | 'scratched' | 'void';
  points: number;
  prizeState?: 'active' | 'held' | 'void';
  voidedBy?: string;
}

interface ScratchPrizeState {
  status: 'active' | 'void';
  held: boolean;
  voidedBy?: string;
}

interface ScratchReconcileInput {
  /** The order's status. */
  status: string;
  /** Cancelled, returned or refunded. */
  ended: boolean;
  /** Delivered, or a return is open. */
  reachedCustomer: boolean;
  card: ScratchCardState | null;
  /** users/{uid}/rewardLedger/scratch_{rzp}, when it exists. */
  prize: ScratchPrizeState | null;
  /** scratchCardEligible's answer, when no card exists yet. */
  give: ScratchTiming | null;
}

interface ScratchReconcilePlan {
  card: 'create' | 'void' | 'restore' | null;
  prize: 'void' | 'restore' | 'hold' | 'release' | null;
  /** The card's new prizeState, only when it differs. */
  prizeState: 'active' | 'held' | 'void' | null;
}

/**
 * What reconcile changes on an order's card and its prize entry. A won prize
 * follows the order like earned points: spendable only while the order sits
 * at delivered, void when it ends, restored if the shop reopens it. A prize
 * or card voided by anyone but the server is left alone.
 */
function planScratchReconcile(i: ScratchReconcileInput): ScratchReconcilePlan {
  const plan: ScratchReconcilePlan = { card: null, prize: null, prizeState: null };
  const c = i.card;
  if (!c) {
    if (i.give && !i.ended) plan.card = 'create';
    return plan;
  }
  if (c.status === 'new') {
    if (i.ended) plan.card = 'void';
    return plan;
  }
  if (c.status === 'void') {
    if (c.voidedBy === 'server' && !i.ended && i.reachedCustomer) plan.card = 'restore';
    return plan;
  }
  const p = i.prize;
  if (!p || !(c.points > 0)) return plan;
  const held = i.status !== 'delivered';
  let next: 'active' | 'held' | 'void';
  if (p.status === 'active') {
    if (i.ended) {
      plan.prize = 'void';
      next = 'void';
    } else {
      if (held !== p.held) plan.prize = held ? 'hold' : 'release';
      next = held ? 'held' : 'active';
    }
  } else if (p.voidedBy === 'server' && !i.ended && i.reachedCustomer) {
    plan.prize = 'restore';
    next = held ? 'held' : 'active';
  } else {
    next = 'void';
  }
  if (c.prizeState !== next) plan.prizeState = next;
  return plan;
}
// <<< scratch-core

// >>> coin-core
type CoinType = 'silver' | 'gold';

interface CoinGiftSettings {
  enabled: boolean;
  /** Rupees of goods (cart value before coupons, delivery and rewards) at or above which an order gets a coin. */
  minOrder: number;
  /** Every Nth coin order is gold (4: orders 4, 8, 12 ...); 0 = never gold, all silver. */
  goldEvery: number;
}

const DEFAULT_COIN_SETTINGS: CoinGiftSettings = { enabled: false, minOrder: 3500, goldEvery: 4 };

function normaliseCoinSettings(raw: Partial<CoinGiftSettings> | null | undefined): CoinGiftSettings {
  const whole = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };
  const d = DEFAULT_COIN_SETTINGS;
  return {
    enabled: raw?.enabled === true,
    minOrder: whole(raw?.minOrder, d.minOrder, 0, 10_000_000),
    goldEvery: whole(raw?.goldEvery, d.goldEvery, 0, 100),
  };
}

/** The coin for place `seq` (1-based) in the customer's current run of coins; the run ends with a gold one. */
function coinTypeFor(seq: number, s: CoinGiftSettings): CoinType {
  return s.goldEvery > 0 && seq >= s.goldEvery ? 'gold' : 'silver';
}

/** One of the customer's other coins that is still active. */
interface CoinSeen {
  type: CoinType;
  /** When it was decided, ms. */
  decidedAtMs: number;
}

/**
 * The next coin's place in the customer's current run: one more than the
 * active coins decided since their latest active gold. A cancelled coin drops
 * out, so cancelling an earlier order can never give two golds in a row.
 */
function nextRunPlace(others: CoinSeen[]): number {
  const lastGold = others.reduce((t, c) => (c.type === 'gold' ? Math.max(t, c.decidedAtMs) : t), -Infinity);
  return others.filter((c) => c.decidedAtMs > lastGold).length + 1;
}

interface CoinGiftRecord {
  type: CoinType;
  /** Its place in the customer's run of coins (1-based; gold ends the run). */
  seq: number;
  status: 'active' | 'void';
  voidedBy?: string;
}

interface CoinPlanInput {
  settings: CoinGiftSettings;
  /** The payment's existing gift, if one was given. */
  gift: CoinGiftRecord | null;
  /** Rupees of goods before coupons (payments.subtotal). */
  goodsRupees: number;
  /** A dealer-priced order. */
  dealer: boolean;
  /** Cancelled, returned or refunded. */
  ended: boolean;
  /** payments.verifiedAt in ms (0 when unknown). */
  paidAtMs: number;
  /** When the switch was last turned on (siteSettings/coinGift.enabledAt), 0 when unknown. */
  enabledAtMs: number;
  /** The customer's other coin gifts that are still active. */
  others: CoinSeen[];
}

type CoinPlan =
  | { action: 'create'; type: CoinType; seq: number }
  | { action: 'void' }
  | { action: 'restore' }
  | { action: 'none' };

/**
 * What reconcile does with an order's coin. A coin is decided once and never
 * changes type (the card may already be packed); it is voided when the order
 * ends, so it no longer counts towards the next gold, and restored if the shop
 * reopens the order. A coin voided by the shop by hand is left alone.
 */
function planCoinGift(i: CoinPlanInput): CoinPlan {
  const g = i.gift;
  if (g) {
    if (g.status === 'active' && i.ended) return { action: 'void' };
    if (g.status === 'void' && g.voidedBy === 'server' && !i.ended) return { action: 'restore' };
    return { action: 'none' };
  }
  if (!i.settings.enabled || i.ended || i.dealer) return { action: 'none' };
  if (!(i.goodsRupees >= i.settings.minOrder)) return { action: 'none' };
  // No coins for orders paid while the switch was off (deviceless server times: a minute's slack).
  if (i.paidAtMs > 0 && i.paidAtMs < i.enabledAtMs - 60_000) return { action: 'none' };
  const seq = nextRunPlace(i.others);
  return { action: 'create', type: coinTypeFor(seq, i.settings), seq };
}
// <<< coin-core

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

// >>> partner-core
type PartnerTier = 'silver' | 'gold';

/** The money settings of partnerSettings/main (the server reads only these). */
interface PartnerMoneySettings {
  /** The programme's own runtime switch. Off: partner codes do nothing at checkout. */
  enabled: boolean;
  /** Commission for every approved partner, percent of the sales value. */
  silverPercent: number;
  /** Commission once lifetime delivered sales reach goldThreshold. */
  goldPercent: number;
  /** Rupees of lifetime delivered sales that switch a partner to Gold. */
  goldThreshold: number;
  /** Discount a customer gets with a partner's code (percent of the products). */
  customerDiscountPercent: number;
  /** Extra days earnings stay held after delivery (the return window always applies). */
  holdDays: number;
}

const DEFAULT_PARTNER_MONEY: PartnerMoneySettings = {
  enabled: false,
  silverPercent: 15,
  goldPercent: 30,
  goldThreshold: 200_000,
  customerDiscountPercent: 0,
  holdDays: 0,
};

function partnerNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const partnerMoney = (n: number) => Math.round(n * 100) / 100;

function normalisePartnerMoney(raw: Partial<PartnerMoneySettings> | null | undefined): PartnerMoneySettings {
  const d = DEFAULT_PARTNER_MONEY;
  const pct = (v: unknown, f: number) => Math.round(partnerNum(v, f, 0, 90) * 100) / 100;
  return {
    enabled: raw?.enabled === true,
    silverPercent: pct(raw?.silverPercent, d.silverPercent),
    goldPercent: pct(raw?.goldPercent, d.goldPercent),
    goldThreshold: Math.round(partnerNum(raw?.goldThreshold, d.goldThreshold, 1, 1_000_000_000)),
    customerDiscountPercent: pct(raw?.customerDiscountPercent, d.customerDiscountPercent),
    holdDays: Math.round(partnerNum(raw?.holdDays, d.holdDays, 0, 90)),
  };
}

/**
 * The partner's tier. An admin override wins; otherwise Gold once lifetime
 * delivered sales reach the threshold, Silver before.
 */
function partnerTierFor(lifetimeSales: number, s: PartnerMoneySettings, override?: unknown): PartnerTier {
  if (override === 'gold' || override === 'silver') return override;
  return (Number(lifetimeSales) || 0) >= s.goldThreshold ? 'gold' : 'silver';
}

function partnerRate(tier: PartnerTier, s: PartnerMoneySettings): number {
  return tier === 'gold' ? s.goldPercent : s.silverPercent;
}

/** Commission on one order's sales value, in rupees and paise. */
function partnerCommission(sales: number, ratePercent: number): number {
  const v = Number(sales) || 0;
  const r = Number(ratePercent) || 0;
  return v > 0 && r > 0 ? partnerMoney((v * r) / 100) : 0;
}

/**
 * The checkout discount a partner code gives: the partner's own tier percent
 * when they use their own code (family discount, no commission), otherwise
 * the customer discount setting.
 */
function partnerDiscountPercent(family: boolean, tier: PartnerTier, s: PartnerMoneySettings): number {
  return family ? partnerRate(tier, s) : s.customerDiscountPercent;
}

/** Whole rupees off the products, the same formula as a percent coupon. */
function partnerDiscount(subtotal: number, percent: number): number {
  const v = Number(subtotal) || 0;
  const p = Number(percent) || 0;
  return v > 0 && p > 0 ? Math.floor((v * p) / 100) : 0;
}

/** What the customer paid for the products: after every discount, delivery excluded. */
function partnerSalesValue(i: { subtotal: number; discount: number; pointsValue?: number; cashback?: number }): number {
  const v = (Number(i.subtotal) || 0) - (Number(i.discount) || 0) - (Number(i.pointsValue) || 0) - (Number(i.cashback) || 0);
  return Math.max(0, partnerMoney(v));
}

const IST_OFFSET_MS = 330 * 60_000;

/** "YYYY-MM" of a time in India (the month an order counts in). */
function partnerMonthKey(ms: number): string {
  const d = new Date((Number(ms) || 0) + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** One credited order, as partners/{uid}/earnings/{orderId} holds it. */
interface PartnerEarningLike {
  amount: number;
  /** The order's sales value: kept on partnerPrivate/<uid>/orders/<id>, never on the earning (spec decision 6). */
  sales?: number;
  units: number;
  state: 'held' | 'active' | 'void';
  family?: boolean;
  savings?: number;
  /** When the return window ends (ms). Sales count towards unlocks only after it. */
  unlockAtMs?: number;
  /**
   * The admin's check (possible self-referral): 'pending' holds the commission
   * and the unlock credit until the admin decides; 'cleared' = pay it; 'own' =
   * the partner's own order (then family, amount 0).
   */
  review?: 'pending' | 'cleared' | 'own';
}

interface PartnerTotals {
  /** Delivered sales value, family orders and voided orders excluded. */
  lifetimeSales: number;
  unitsSold: number;
  /** Commission on orders that are not void (held and active). */
  earnedTotal: number;
  /** Family-discount savings on orders that are not void. */
  familySavings: number;
}

/** The partner's server totals, recomputed from the earnings (idempotent). */
function partnerTotals(rows: PartnerEarningLike[]): PartnerTotals {
  let lifetimeSales = 0;
  let unitsSold = 0;
  let earnedTotal = 0;
  let familySavings = 0;
  for (const r of rows) {
    if (r.state === 'void') continue;
    if (r.family) {
      familySavings += Number(r.savings) || 0;
      continue;
    }
    lifetimeSales += Number(r.sales) || 0;
    unitsSold += Math.max(0, Math.floor(Number(r.units) || 0));
    earnedTotal += Number(r.amount) || 0;
  }
  return {
    lifetimeSales: partnerMoney(lifetimeSales),
    unitsSold,
    earnedTotal: partnerMoney(earnedTotal),
    familySavings: partnerMoney(familySavings),
  };
}
/**
 * Sales that may unlock perks, silver and the Gold tier: delivered orders whose
 * return window has ended (state active and unlockAt passed). A held order or
 * one still inside the window could still be returned, so it never counts here;
 * lifetimeSales (admin display) counts it. nextUnlockMs: when the next active
 * order leaves its window, so the views can be refreshed then.
 */
function partnerUnlocked(rows: PartnerEarningLike[], nowMs: number): { unlockedSales: number; nextUnlockMs: number | null } {
  let unlockedSales = 0;
  let nextUnlockMs: number | null = null;
  for (const r of rows) {
    if (r.state !== 'active' || r.family || r.review === 'pending') continue;
    const at = Number(r.unlockAtMs);
    if (Number.isFinite(at) && at <= nowMs) unlockedSales += Number(r.sales) || 0;
    else if (Number.isFinite(at) && (nextUnlockMs === null || at < nextUnlockMs)) nextUnlockMs = at;
  }
  return { unlockedSales: partnerMoney(unlockedSales), nextUnlockMs };
}
/** The payment record's partner fields from the rw_partner note ("uid|CODE|sales|units|f|savings"); {} when absent or malformed. */
function partnerFieldsFromNote(note: unknown): Record<string, string | number | boolean> {
  const parts = typeof note === 'string' ? note.split('|') : [];
  if (parts.length !== 6 || !parts[0] || !/^[A-Z0-9]{4,16}$/.test(parts[1])) return {};
  const num = (v: string) => Math.max(0, Number(v) || 0);
  return {
    partnerUid: parts[0],
    partnerCode: parts[1],
    partnerSales: num(parts[2]),
    partnerUnits: Math.floor(num(parts[3])),
    partnerFamily: parts[4] === '1',
    partnerSavings: num(parts[5]),
  };
}

type PerkId =
  | 'catalogue'
  | 'photos'
  | 'pamphlets'
  | 'masterclass'
  | 'passGroup'
  | 'passSolo'
  | 'promoTeam'
  | 'onlinePromo'
  | 'standee'
  | 'uniforms'
  | 'trip';

interface PerkRule {
  /** Rupees of lifetime delivered sales; 0 = from approval. */
  unlockAt: number;
  /** For counted perks: how many claims. */
  count: number;
}

/** The client's PLANS.pdf. Keep in step with perkDefaults() in firestore.rules (tests/partnerRules.test.ts). */
const DEFAULT_PERK_RULES: Record<PerkId, PerkRule> = {
  catalogue: { unlockAt: 0, count: 1 },
  photos: { unlockAt: 0, count: 1 },
  pamphlets: { unlockAt: 10_000, count: 1 },
  masterclass: { unlockAt: 20_000, count: 6 },
  passGroup: { unlockAt: 30_000, count: 20 },
  passSolo: { unlockAt: 30_000, count: 4 },
  promoTeam: { unlockAt: 30_000, count: 1 },
  onlinePromo: { unlockAt: 30_000, count: 1 },
  standee: { unlockAt: 50_000, count: 1 },
  uniforms: { unlockAt: 100_000, count: 1 },
  trip: { unlockAt: 100_000, count: 1 },
};

const DEFAULT_SILVER_STEP = 10_000;

/** Grams of silver earned: 1 g per full silverStep of lifetime sales. */
const silverGrams = (lifetimeSales: number, step = DEFAULT_SILVER_STEP) =>
  step > 0 ? Math.max(0, Math.floor((Number(lifetimeSales) || 0) / step)) : 0;

/**
 * What the partner may see on partners/<uid> (spec decision 6): the tier, the
 * silver grams earned and which perks are unlocked, from unlockedSales
 * (partnerUnlocked), never from sales still inside the return window. The sales value itself
 * stays on partnerPrivate/<uid>, which only the admin and the server read.
 */
interface PartnerView {
  tier: PartnerTier;
  silverGrams: number;
  perksUnlocked: PerkId[];
}

function partnerView(unlockedSales: number, raw: Record<string, unknown> | null | undefined, override?: unknown): PartnerView {
  const sales = Number(unlockedSales) || 0;
  const perks = (raw?.perks && typeof raw.perks === 'object' ? raw.perks : {}) as Record<string, { unlockAt?: unknown } | undefined>;
  const step = Math.round(partnerNum(raw?.silverStep, DEFAULT_SILVER_STEP, 100, 10_000_000));
  const ids = Object.keys(DEFAULT_PERK_RULES) as PerkId[];
  return {
    tier: partnerTierFor(sales, normalisePartnerMoney(raw as Partial<PartnerMoneySettings> | null | undefined), override),
    silverGrams: silverGrams(sales, step),
    perksUnlocked: ids.filter((id) => sales >= Math.round(partnerNum(perks[id]?.unlockAt, DEFAULT_PERK_RULES[id].unlockAt, 0, 1_000_000_000))),
  };
}
// <<< partner-core

const CURRENCIES = ['points', 'cashback'] as const;
const ENDED_STATUSES = ['cancelled', 'returned', 'refunded'];
const DAY_MS = 86_400_000;
const RAZORPAY_TIMEOUT_MS = 2500;
/** Why the server voided a spend hold. verify-payment and reconcile undo only this kind. */
const RELEASED = 'payment-not-completed';

/** A return is open: earned points stay frozen until it is settled. */
const isReturnOpen = (order: Record<string, any>) =>
  order.status === 'returnRequested' ||
  order.status === 'returnScheduled' ||
  (order.status === 'picked' && !!order.returnScheduledAt);

const isAlreadyExists = (err: any) => err?.code === 6 || /already exists/i.test(String(err?.message || ''));

/** Create a ledger entry unless one with this id exists. Returns true when it wrote. */
async function createOnce(ref: admin.firestore.DocumentReference, data: Record<string, unknown>): Promise<boolean> {
  try {
    await ref.create(data);
    return true;
  } catch (err) {
    if (isAlreadyExists(err)) return false;
    throw err;
  }
}

const millis = (v: any): number => (typeof v?.toMillis === 'function' ? v.toMillis() : 0);
const whole = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
const money = (v: unknown) => Math.max(0, Number(v) || 0);

/** The customer's return window. Change together with firestore.rules isValidReturnRequest and src/lib/returnWindow.ts (tests/returnWindow.test.ts checks all three). */
const RETURN_WINDOW_DAYS = 7;

/**
 * When earned points (and a scratch prize) unlock: unlockDays after the server
 * first sees the delivery, and never before the customer's return window
 * closes, so points can't be spent and then taken back by a return. A
 * delivery time in the future (it is written from the shop's or the delivery
 * partner's device) keeps returns open longer, so it delays the points too.
 */
const unlockAtMs = (nowMs: number, deliveredAt: unknown, unlockDays: number) =>
  Math.max(nowMs + unlockDays * DAY_MS, millis(deliveredAt) > 0 ? millis(deliveredAt) + RETURN_WINDOW_DAYS * DAY_MS : 0);

/** GET from the Razorpay API with a time limit. Throws when Razorpay cannot be asked. */
async function razorpayGet<T>(path: string): Promise<T> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error('Razorpay keys are not configured');
  const basic = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const resp = await fetch(`https://api.razorpay.com/v1/${path}`, {
    headers: { Authorization: `Basic ${basic}` },
    signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Razorpay lookup failed (HTTP ${resp.status})`);
  return (await resp.json()) as T;
}

interface RazorpayOrder {
  id: string;
  status: string;
  amount: number;
  amount_paid: number;
  notes?: Record<string, string>;
}

/** A new Razorpay order (the Guru Portal registration fee; shop orders are made by api/create-order.ts). */
async function razorpayCreateOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error('Razorpay keys are not configured');
  const resp = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
    signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Razorpay order failed (HTTP ${resp.status})`);
  return (await resp.json()) as RazorpayOrder;
}

/**
 * Where a Razorpay order's money stands:
 *   paid     captured (or authorized, awaiting capture)
 *   waiting  a payment was started and may still complete (e.g. a UPI request)
 *   unpaid   nothing is on its way
 */
async function paymentState(rzpOrderId: string): Promise<{ state: 'paid' | 'waiting' | 'unpaid'; order: RazorpayOrder }> {
  const order = await razorpayGet<RazorpayOrder>(`orders/${encodeURIComponent(rzpOrderId)}`);
  if (order.status === 'paid' || Number(order.amount_paid) > 0) return { state: 'paid', order };
  if (order.status === 'created') return { state: 'unpaid', order };
  const { items = [] } = await razorpayGet<{ items?: Array<{ status: string }> }>(
    `orders/${encodeURIComponent(rzpOrderId)}/payments`,
  );
  if (items.some((p) => p.status === 'captured' || p.status === 'authorized')) return { state: 'paid', order };
  if (items.some((p) => p.status === 'created')) return { state: 'waiting', order };
  return { state: 'unpaid', order };
}

interface PaymentRecord {
  uid: string;
  /** SHA-256 of the cart it paid for (cartKey). */
  cartHash?: string;
  amountPaise: number;
  base: number;
  points: number;
  pointsValue: number;
  cashback: number;
  /** A dealer-priced order: earns nothing and gets no scratch card. */
  dealer?: boolean;
  regularSubtotal?: number;
  /** An academy partner's code was used (from the rw_partner note). */
  partnerUid?: string;
  partnerCode?: string;
  partnerSales?: number;
  partnerUnits?: number;
  partnerFamily?: boolean;
  partnerSavings?: number;
  /** Rupees of goods before coupons, delivery and rewards (rw_sub note; older payments lack it). */
  subtotal?: number;
}

/** payments/<rzp> from a paid Razorpay order's notes (what verify-payment writes). */
async function writePaymentRecord(
  db: admin.firestore.Firestore,
  rzp: string,
  order: RazorpayOrder,
): Promise<PaymentRecord | null> {
  const notes = order.notes || {};
  if (!notes.rw_uid) return null;
  const record = {
    uid: String(notes.rw_uid),
    razorpayOrderId: rzp,
    amountPaise: whole(order.amount),
    base: money(notes.rw_base),
    points: whole(notes.rw_points),
    pointsValue: money(notes.rw_pv),
    cashback: whole(notes.rw_cashback),
    cartHash: String(notes.rw_cart || ''),
    ...(notes.rw_sub != null && String(notes.rw_sub) !== '' ? { subtotal: money(notes.rw_sub) } : {}),
    ...(notes.rw_dealer === '1' ? { dealer: true, regularSubtotal: money(notes.rw_regular) } : {}),
    ...partnerFieldsFromNote(notes.rw_partner),
    status: 'verified',
    verifiedAt: admin.firestore.Timestamp.now(),
    source: 'reconcile',
  };
  await db.collection('payments').doc(rzp).set(record, { merge: true });
  return record;
}

/**
 * The server's record of a payment: payments/<rzp>, or Razorpay itself when
 * verify-payment could not write it (the record is then written here). Null
 * when the Razorpay order is not paid. Throws when Razorpay cannot be asked.
 */
async function loadPayment(db: admin.firestore.Firestore, rzp: string): Promise<PaymentRecord | null> {
  const snap = await db.collection('payments').doc(rzp).get();
  if (snap.exists) return snap.data() as PaymentRecord;
  // A manual UPI payment has no Razorpay order: it counts only once the shop approved it.
  if (rzp.startsWith('upi_')) return null;
  const { state, order } = await paymentState(rzp);
  return state === 'paid' ? writePaymentRecord(db, rzp, order) : null;
}

const spendNote = (currency: RewardCurrency, amount: number) =>
  currency === 'points' ? `Used ${amount} points on an order` : `Used ₹${amount} wallet cashback on an order`;

/**
 * The customer's payment records with the status each order is at now, the
 * rows tierSpend (rewards-core) works on. Server records only: never order.total.
 */
async function tierRows(db: admin.firestore.Firestore, uid: string): Promise<Array<TierSpendRow & { base: number }>> {
  const payments = await db.collection('payments').where('uid', '==', uid).get();
  if (payments.docs.length === 0) return [];
  const orders = await db.getAll(...payments.docs.map((d) => db.collection('orders').doc(d.id)));
  return payments.docs.map((d, i) => {
    const p = d.data() || {};
    return { id: d.id, amountPaise: Number(p.amountPaise) || 0, base: money(p.base), dealer: p.dealer === true, orderStatus: String(orders[i].data()?.status || '') };
  });
}

/**
 * The customer's tier spend without this order: rupees paid online for their
 * other delivered orders that were not dealer-priced, from the server's
 * payment records (tierSpend in rewards-core).
 */
async function tierSpendBefore(db: admin.firestore.Firestore, uid: string, rzp: string): Promise<number> {
  return tierSpend(await tierRows(db, uid), rzp);
}

/**
 * An order that ended (returned, cancelled, refunded) no longer counts toward
 * tier spend, so it must stop lifting the multiplier of the orders it helped.
 * An earn already booked at a multiplier above 1 is taken back to the tier the
 * customer would have had without the ended order:
 *   - only down, never up, and only when taking this order out lowers the
 *     tier (so editing the tier thresholds later, or an order that lifted
 *     nothing, moves no earn);
 *   - only the boost goes: the amount is worked out again from the payment's
 *     base at the lower multiplier (when the points rate is unchanged since
 *     the earn; otherwise it keeps the ratio newMultiplier / oldMultiplier);
 *   - the earn keeps its status (active or held); voided earns are left alone.
 * Such an earn unlocks after the return window of the order that lifted it
 * closed, so the points have not been spendable yet.
 */
async function removeTierBoost(
  db: admin.firestore.Firestore,
  uid: string,
  endedRzp: string,
  endedPaise: number,
  settings: RewardSettings,
  now: admin.firestore.Timestamp,
): Promise<string[]> {
  const ledger = db.collection('users').doc(uid).collection('rewardLedger');
  const boosted = (await ledger.get()).docs.filter((d) => {
    const x = d.data();
    return x.kind === 'earn' && x.status !== 'void' && Number(x.multiplier) > 1 && x.razorpayOrderId && x.razorpayOrderId !== endedRzp;
  });
  if (!boosted.length) return [];
  const rows = await tierRows(db, uid);
  const changed: string[] = [];
  for (const d of boosted) {
    const x = d.data();
    const rzp = String(x.razorpayOrderId);
    const spend = tierSpend(rows, rzp);
    const index = tierIndexForSpend(spend, settings.tiers);
    if (tierIndexForSpend(spend + endedPaise / 100, settings.tiers) <= index) continue;
    const tier = settings.tiers[index];
    const from = Math.round(Number(x.multiplier) * 100);
    const to = Math.round(Math.min(Number(x.multiplier), tier.multiplier) * 100);
    if (!(to < from)) continue;
    const row = rows.find((r) => r.id === rzp);
    const base = row ? Math.min(row.base, row.amountPaise / 100) : 0;
    const amount =
      pointsForBase(base, settings, from / 100) === Number(x.amount)
        ? pointsForBase(base, settings, to / 100)
        : Math.floor((Number(x.amount) * to) / from + 1e-9);
    // Re-read in a transaction so a void or a second return at the same time is not overwritten.
    const did = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(d.ref)).data();
      if (!cur || cur.status === 'void' || Number(cur.multiplier) !== Number(x.multiplier) || Number(cur.amount) !== Number(x.amount)) return false;
      tx.update(d.ref, {
        amount,
        multiplier: to / 100,
        tierName: tier.name,
        amountBefore: cur.amountBefore ?? cur.amount,
        boostRemovedAt: now,
        boostRemovedBy: endedRzp,
      });
      return true;
    });
    if (!did) continue;
    changed.push(`${d.ref.id}:tier`);
    // What the order page shows; reconciling that order repairs it if this fails.
    await db.collection('orders').doc(rzp).update({ pointsEarned: amount }).catch((err: unknown) => {
      console.warn('[notify-order] points shown on order', rzp, 'not updated:', err instanceof Error ? err.message : err);
    });
  }
  return changed;
}

/**
 * Bring a customer's reward ledger in line with one order. Idempotent: entry
 * ids are fixed per payment and each step moves an entry to the state the
 * order calls for, so running it twice changes nothing.
 *
 * Trusts only server facts: the payment record (what was paid, by whom, which
 * points/cashback it spent and the base points are earned on) and the order's
 * status, which only the shop and its delivery partners can set. An order is
 * considered only at orders/<razorpay order id> - one order per payment - so a
 * copy of an order cannot earn or refund a second time.
 *
 *   spend   spend_<rzp>_<currency>  confirmed once the payment is verified
 *   earn    earn_<rzp>              created on first delivery, unlocking
 *                                   unlockDays later; frozen while a return is
 *                                   open; void when the order ends; restored if
 *                                   the shop reopens it; records tierName /
 *                                   multiplier (the tier before this order).
 *                                   When an order that helped lift that tier
 *                                   ends, the boost is taken off (see
 *                                   removeTierBoost).
 *                                   Dealer-priced orders (payments.dealer) earn
 *                                   nothing (base 0) and get no scratch card
 *   refund  refund_<rzp>_<currency> what the payment spent, while the order is
 *                                   cancelled / returned / refunded; taken back
 *                                   if it is reopened
 *   scratch scratchCards/<rzp>      given on delivery (Scratch & Win), cancelled
 *           and scratch_<rzp>       while unscratched if the order ends; a won
 *                                   prize follows the order like earn_<rzp>
 *                                   (see reconcileScratchCard)
 */
export async function reconcileRewards(
  db: admin.firestore.Firestore,
  orderId: string,
  order: Record<string, any>,
): Promise<{ changed: string[]; skipped?: string }> {
  const uid = String(order.userId || '');
  const rzp = String(order.razorpayOrderId || '');
  if (!uid) return { changed: [], skipped: 'no_customer' };
  if (!rzp) return { changed: [], skipped: 'not_paid_online' };
  if (orderId !== rzp) return { changed: [], skipped: 'order_not_bound_to_payment' };

  const payment = await loadPayment(db, rzp);
  if (!payment) return { changed: [], skipped: 'payment_not_verified' };
  if (payment.uid !== uid) return { changed: [], skipped: 'payment_belongs_to_another_customer' };

  const settingsSnap = await db.collection('siteSettings').doc('rewards').get();
  const settings = normaliseRewardSettings(
    settingsSnap.exists ? (settingsSnap.data() as Partial<RewardSettings>) : null,
  );
  const ledger = db.collection('users').doc(uid).collection('rewardLedger');
  const now = admin.firestore.Timestamp.now();
  const status = String(order.status || '');
  const ended = ENDED_STATUSES.includes(status);
  const returnOpen = isReturnOpen(order);
  const changed: string[] = [];
  const orderUpdate: Record<string, unknown> = {};
  // Flag the order once (rewardsLate) so the shop sees it, even if the flag is later cleared by hand.
  const flagLate = () => {
    if (order.rewardsLate === true) return;
    orderUpdate.rewardsLate = true;
    orderUpdate.needsManualReview = true;
    orderUpdate.manualReviewReason =
      'Points or cashback reserved for this payment were released before it completed, then spent again: the customer balance may be below zero.';
  };

  const spendRefs = { points: ledger.doc(`spend_${rzp}_points`), cashback: ledger.doc(`spend_${rzp}_cashback`) };
  const refundRefs = { points: ledger.doc(`refund_${rzp}_points`), cashback: ledger.doc(`refund_${rzp}_cashback`) };
  const earnRef = ledger.doc(`earn_${rzp}`);
  const [spendP, spendC, refundP, refundC, earnSnap] = await Promise.all([
    spendRefs.points.get(),
    spendRefs.cashback.get(),
    refundRefs.points.get(),
    refundRefs.cashback.get(),
    earnRef.get(),
  ]);
  const spendSnaps = { points: spendP, cashback: spendC };
  const refundSnaps = { points: refundP, cashback: refundC };

  // 1. Spends: the payment is verified, so what it reserved is final.
  const spent: Record<RewardCurrency, number> = { points: 0, cashback: 0 };
  for (const currency of CURRENCIES) {
    const want = whole(currency === 'points' ? payment.points : payment.cashback);
    const ref = spendRefs[currency];
    const d = spendSnaps[currency].data();
    if (!d) {
      if (want <= 0) continue;
      const wrote = await createOnce(ref, {
        currency,
        amount: -want,
        kind: 'spend',
        status: 'active',
        hold: false,
        unlockAt: now,
        razorpayOrderId: rzp,
        orderId,
        note: spendNote(currency, want),
        createdAt: now,
        confirmedAt: now,
        createdBy: 'server',
      });
      if (wrote) changed.push(ref.id);
      spent[currency] = want;
    } else if (d.status === 'active') {
      if (d.hold === true) {
        await ref.update({ hold: false, confirmedAt: now, orderId });
        changed.push(`${ref.id}:confirm`);
      }
      // verify-payment already re-spent a released reservation (paid late).
      if (d.late === true) flagLate();
      spent[currency] = -Number(d.amount) || 0;
    } else if (d.voidReason === RELEASED) {
      // Released as abandoned, then paid after all: spend it after all.
      await ref.update({ status: 'active', hold: false, late: true, confirmedAt: now, orderId });
      changed.push(`${ref.id}:late`);
      spent[currency] = -Number(d.amount) || 0;
      flagLate();
    }
    // Voided by the shop: leave it.
  }

  // 2. Earned points.
  const e = earnSnap.data();
  let earn: { points: number; state: 'active' | 'held' | 'void'; unlockAt: admin.firestore.Timestamp } | null = e
    ? {
        points: Number(e.amount) || 0,
        state: e.status === 'void' ? 'void' : e.held === true ? 'held' : 'active',
        unlockAt: e.unlockAt,
      }
    : null;
  const reachedCustomer = status === 'delivered' || returnOpen;
  if (!e) {
    // Dealer-priced orders earn nothing, even if rw_base ever stops being 0.
    if (reachedCustomer && settings.enabled && payment.dealer !== true) {
      const base = Math.min(money(payment.base), money(payment.amountPaise) / 100);
      // The tier the customer had reached before this order sets its multiplier.
      const tier = base > 0 ? settings.tiers[tierIndexForSpend(await tierSpendBefore(db, uid, rzp), settings.tiers)] : settings.tiers[0];
      const points = pointsForBase(base, settings, tier.multiplier);
      if (points > 0) {
        const unlockAt = admin.firestore.Timestamp.fromMillis(
          unlockAtMs(now.toMillis(), order.deliveredAt, settings.unlockDays),
        );
        const wrote = await createOnce(earnRef, {
          currency: 'points',
          amount: points,
          kind: 'earn',
          tierName: tier.name,
          multiplier: tier.multiplier,
          status: 'active',
          held: returnOpen,
          unlockAt,
          orderId,
          razorpayOrderId: rzp,
          note: `Earned on order ${order.orderId || orderId}`,
          createdAt: now,
          createdBy: 'server',
        });
        if (wrote) {
          changed.push(earnRef.id);
          earn = { points, state: returnOpen ? 'held' : 'active', unlockAt };
        }
      }
    }
  } else if (ended) {
    if (e.status === 'active') {
      await earnRef.update({ status: 'void', voidedAt: now, voidedBy: 'server', voidReason: `order-${status}` });
      changed.push(`${earnRef.id}:void`);
      earn!.state = 'void';
    }
  } else if (e.status === 'void') {
    if (e.voidedBy === 'server' && reachedCustomer) {
      await earnRef.update({ status: 'active', held: returnOpen, restoredAt: now });
      changed.push(`${earnRef.id}:restore`);
      earn!.state = returnOpen ? 'held' : 'active';
    }
  } else {
    // Spendable only while the order sits at delivered.
    const held = status !== 'delivered';
    if ((e.held === true) !== held) {
      await earnRef.update({ held });
      changed.push(`${earnRef.id}:${held ? 'hold' : 'release'}`);
      earn!.state = held ? 'held' : 'active';
    }
  }

  // 2b. An order that ended no longer lifts the multiplier of the orders it helped.
  if (ended && payment.dealer !== true && order.deliveredAt) {
    changed.push(...(await removeTierBoost(db, uid, rzp, Number(payment.amountPaise) || 0, settings, now)));
  }

  // 3. Refunds of what the payment spent.
  for (const currency of CURRENCIES) {
    const ref = refundRefs[currency];
    const r = refundSnaps[currency].data();
    const amount = spent[currency];
    const label = order.orderId || orderId;
    if (ended && amount > 0) {
      if (!r) {
        const wrote = await createOnce(ref, {
          currency,
          amount,
          kind: 'refund',
          status: 'active',
          unlockAt: now,
          orderId,
          razorpayOrderId: rzp,
          note:
            currency === 'points'
              ? `${amount} points returned: order ${label} ${status}`
              : `₹${amount} cashback returned: order ${label} ${status}`,
          createdAt: now,
          createdBy: 'server',
        });
        if (wrote) changed.push(ref.id);
      } else if (r.status === 'void' && r.voidedBy === 'server') {
        await ref.update({ status: 'active', restoredAt: now });
        changed.push(`${ref.id}:restore`);
      }
    } else if (!ended && r?.status === 'active' && r.createdBy === 'server') {
      await ref.update({ status: 'void', voidedAt: now, voidedBy: 'server', voidReason: 'order-reopened' });
      changed.push(`${ref.id}:void`);
    }
  }

  // 4. Scratch card: given on delivery, cancelled (or its prize voided) when the order ends.
  changed.push(...(await reconcileScratchCard(db, uid, rzp, payment, settings)));

  // 4c. Lakshmi coin card: silver or gold, decided once when the order is paid (see reconcileCoinGift).
  changed.push(...(await reconcileCoinGift(db, uid, rzp)));

  // 4d. Play & Win prize from this order's bonus game: taken back when the order ends.
  if (ended) changed.push(...(await voidPlayPrize(db, uid, rzp, status, now)));

  // 4b. Academy partner commission on this order (see reconcilePartner).
  if (payment.partnerUid && payment.partnerCode) {
    const p = await reconcilePartner(db, orderId, rzp, order, payment, now);
    changed.push(...p.changed);
    if (order.partnerUid !== payment.partnerUid) orderUpdate.partnerUid = payment.partnerUid;
    if (order.partnerCode !== payment.partnerCode) orderUpdate.partnerCode = payment.partnerCode;
    if (order.partnerFamily !== (payment.partnerFamily === true)) orderUpdate.partnerFamily = payment.partnerFamily === true;
  }

  // 4e. Guru Portal: the students, bill and scheme of a course kit order.
  changed.push(...(await linkGuruKits(db, orderId, order, payment, now)));

  // 5. What the order pages show. Written only when something differs.
  if (order.paymentStatus === 'pending') {
    orderUpdate.paymentStatus = 'paid';
    orderUpdate.paymentVerifiedAt = now;
  }
  if (earn) {
    if (order.pointsEarned !== earn.points) orderUpdate.pointsEarned = earn.points;
    if (order.pointsEarnedState !== earn.state) orderUpdate.pointsEarnedState = earn.state;
    if (millis(order.pointsUnlockAt) !== millis(earn.unlockAt)) orderUpdate.pointsUnlockAt = earn.unlockAt;
  }
  if (Object.keys(orderUpdate).length) {
    await db.collection('orders').doc(orderId).update(orderUpdate);
    changed.push(`order:${Object.keys(orderUpdate).join(',')}`);
  }

  return { changed };
}

/** Last 10 digits of a phone number ('' when shorter): +91 / 0 prefixes and spacing never matter. */
const phoneKey = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
const emailKey = (v: unknown) => String(v ?? '').trim().toLowerCase();
/** Letters and digits only, lower case: "12-4, Temple St" and "12-4 temple st" are the same. */
const textKey = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const keySet = (vals: unknown[], f: (v: unknown) => string) => new Set(vals.map(f).filter(Boolean));

/**
 * Whether a partner-code order looks like the partner's own (2026-11-03
 * security review: a guest checkout or a second account with the own code
 * would otherwise earn commission and unlock credit). Compared with the
 * partner's application, account and saved addresses:
 *   self   'account' | 'phone' | 'email': the buyer is the partner. Treated as
 *          a family order: no commission, no sales towards unlocks.
 *   review 'name' | 'address': only the delivery name or one of the partner's
 *          saved addresses matches. Credited, but held for the admin's check.
 * Exported for tests.
 */
export async function partnerSelfMatch(
  db: admin.firestore.Firestore,
  puid: string,
  partner: Record<string, any>,
  order: Record<string, any>,
  buyerUid: string,
): Promise<{ self?: 'account' | 'phone' | 'email'; review?: 'name' | 'address' }> {
  if (buyerUid && buyerUid === puid) return { self: 'account' };
  const usersCol = db.collection('users');
  const [pUser, addrSnap, bUser] = await Promise.all([
    usersCol.doc(puid).get(),
    usersCol.doc(puid).collection('addresses').get(),
    buyerUid && /^[\w-]{1,128}$/.test(buyerUid) ? usersCol.doc(buyerUid).get() : Promise.resolve(null),
  ]);
  const pu = pUser.data() || {};
  const saved = addrSnap.docs.map((d) => d.data() || {});
  const bu = bUser?.data() || {};
  const ship = (order.shippingAddress || {}) as Record<string, unknown>;

  const partnerPhones = keySet([partner.phone, pu.phone, pu.phoneNumber, ...saved.flatMap((a) => [a.mobile, a.alternativePhone])], phoneKey);
  const orderPhones = keySet([ship.mobile, ship.alternativePhone, order.userPhone, order.customerPhone, bu.phone, bu.phoneNumber], phoneKey);
  if ([...orderPhones].some((k) => partnerPhones.has(k))) return { self: 'phone' };
  const partnerEmails = keySet([pu.email], emailKey);
  const orderEmails = keySet([order.userEmail, order.customerEmail, bu.email], emailKey);
  if ([...orderEmails].some((k) => partnerEmails.has(k))) return { self: 'email' };

  const name = textKey(ship.fullName);
  if (name.length >= 3 && keySet([partner.name, pu.name, pu.displayName, ...saved.map((a) => a.fullName)], textKey).has(name)) return { review: 'name' };
  const line = textKey(ship.address);
  const pin = textKey(ship.pincode);
  if (line.length >= 4 && saved.some((a) => textKey(a.address) === line && textKey(a.pincode) === pin)) return { review: 'address' };
  return {};
}

/**
 * An academy partner's commission on one paid order, idempotent:
 *   partners/<puid>/earnings/<rzp>  created once when the order reaches the
 *     customer, at the rate of the tier the partner had BEFORE this order
 *     (so Gold applies to orders delivered after the switch). Held while a
 *     return is open or the order is not at delivered, void when the order
 *     ends, restored if it is reopened. Unlocks after the return window
 *     (unlockAtMs). A family order (the partner's own code) earns 0 and
 *     records the savings. An order that is the partner's own by its contact
 *     details (partnerSelfMatch) counts as family too; a weaker match is
 *     credited with review 'pending' until the admin decides
 *     (reviewPartnerEarning). The reason stays on partnerPrivate.
 *   partnerPrivate/<puid> lifetimeSales and orders/<rzp> sales (admin and
 *     server only), and partners/<puid> unitsSold, earnedTotal,
 *     familySavings, tier, silverGrams and perksUnlocked, recomputed from
 *     every earning. The partner never sees a sales value (spec decision 6).
 * The figures come from the payment record (written from create-order's
 * rw_partner note), never from the order or the browser.
 */
export async function reconcilePartner(
  db: admin.firestore.Firestore,
  orderId: string,
  rzp: string,
  order: Record<string, any>,
  payment: PaymentRecord,
  now: admin.firestore.Timestamp,
): Promise<{ changed: string[] }> {
  const changed: string[] = [];
  const puid = String(payment.partnerUid);
  const partnerRef = db.collection('partners').doc(puid);
  // The sales value is ICONOIQ's figure, never the partner's to see (spec
  // decision 6): it lives on partnerPrivate/<puid> (admin and server only).
  const salesOf = db.collection('partnerPrivate').doc(puid).collection('orders');
  const [partnerSnap, settingsSnap] = await Promise.all([
    partnerRef.get(),
    db.collection('partnerSettings').doc('main').get(),
  ]);
  const partner = partnerSnap.data();
  if (!partner) return { changed };
  const s = normalisePartnerMoney(settingsSnap.exists ? (settingsSnap.data() as Partial<PartnerMoneySettings>) : null);
  const status = String(order.status || '');
  const ended = ENDED_STATUSES.includes(status);
  const returnOpen = isReturnOpen(order);
  const reachedCustomer = status === 'delivered' || returnOpen;
  const earnings = partnerRef.collection('earnings');
  const ref = earnings.doc(rzp);
  const e = (await ref.get()).data();
  let family = payment.partnerFamily === true;
  // Back to active: the sales count towards unlocks only once the customer
  // can no longer return the order (never earlier than the existing unlockAt).
  const windowFrom = () => {
    const at = Math.max(millis(e?.unlockAt), millis(order.deliveredAt) > 0 ? millis(order.deliveredAt) + RETURN_WINDOW_DAYS * DAY_MS : 0);
    return at > millis(e?.unlockAt) ? { unlockAt: admin.firestore.Timestamp.fromMillis(at) } : {};
  };

  if (!e) {
    // Credited once, on delivery, only for an approved partner.
    if (reachedCustomer && !ended && partner.status === 'approved') {
      const match = family ? {} : await partnerSelfMatch(db, puid, partner, order, String(order.userId || payment.uid || ''));
      if (match.self) family = true;
      // The tier from sales past their return window only: a held order (or
      // one that can still be returned) never lifts this order to Gold.
      const [eSnap, sSnap] = await Promise.all([earnings.get(), salesOf.get()]);
      const before = partnerUnlocked(partnerRows(eSnap.docs, sSnap.docs), now.toMillis()).unlockedSales;
      const tier = partnerTierFor(before, s, partner.tierOverride);
      // A commission percent the admin set on this partner wins over the tier rate.
      const ownRate = Number(partner.commissionPercent);
      const rate = family ? 0 : Number.isFinite(ownRate) && ownRate > 0 && ownRate <= 90 ? ownRate : partnerRate(tier, s);
      const sales = money(payment.partnerSales);
      // The partner's table shows who bought and for how much (client ask 2026-12-08).
      const customerName = String(order.shippingAddress?.fullName || order.userName || '').trim().slice(0, 60);
      const deliveredMs = millis(order.deliveredAt) || now.toMillis();
      // The private sales value first: an earning never exists without it.
      await salesOf.doc(rzp).set({
        sales,
        orderId,
        createdAt: now,
        ...(match.self ? { selfOrder: match.self } : {}),
        ...(match.review ? { reviewReason: match.review } : {}),
      });
      const wrote = await createOnce(ref, {
        orderId,
        razorpayOrderId: rzp,
        orderNumber: String(order.orderId || orderId),
        amount: family ? 0 : partnerCommission(sales, rate),
        rate,
        sales,
        ...(customerName ? { customerName } : {}),
        tier,
        units: whole(payment.partnerUnits),
        family,
        savings: family ? money(payment.partnerSavings) : 0,
        month: partnerMonthKey(deliveredMs),
        state: status === 'delivered' ? 'active' : 'held',
        unlockAt: admin.firestore.Timestamp.fromMillis(unlockAtMs(now.toMillis(), order.deliveredAt, s.holdDays)),
        ...(match.review && !family ? { review: 'pending' } : {}),
        createdAt: now,
        createdBy: 'server',
      });
      if (wrote) changed.push(`partner:${ref.id}`);
    }
  } else if (ended) {
    if (e.state !== 'void') {
      await ref.update({ state: 'void', voidedAt: now, voidedBy: 'server', voidReason: `order-${status}` });
      changed.push(`partner:${ref.id}:void`);
    }
  } else if (e.state === 'void') {
    if (e.voidedBy === 'server' && reachedCustomer) {
      await ref.update({ state: status === 'delivered' ? 'active' : 'held', restoredAt: now, ...windowFrom() });
      changed.push(`partner:${ref.id}:restore`);
    }
  } else {
    const want = status === 'delivered' ? 'active' : 'held';
    if (e.state !== want) {
      await ref.update({ state: want, ...(want === 'active' ? windowFrom() : {}) });
      changed.push(`partner:${ref.id}:${want === 'held' ? 'hold' : 'release'}`);
    }
  }

  // Totals, tier and unlocks on every reconcile: a return window may have
  // ended since the last one, and a reversal must come off at once.
  if (await refreshPartnerTotals(db, puid, now)) changed.push('partner:totals');
  return { changed };
}

type Snap = admin.firestore.QueryDocumentSnapshot;
/** Every earning joined with its private sales value (by document id). */
function partnerRows(earningDocs: Snap[], salesDocs: Snap[]): PartnerEarningLike[] {
  const sales = new Map(salesDocs.map((d) => [d.id, Number(d.data()?.sales) || 0]));
  return earningDocs.map((d) => {
    const e = d.data() as PartnerEarningLike & { unlockAt?: unknown };
    return { ...e, sales: sales.get(d.id) || 0, unlockAtMs: e.unlockAt ? millis(e.unlockAt) : undefined };
  });
}

/**
 * Recompute a partner's figures from every earning, in one transaction (two
 * reconciles at once cannot undercount):
 *   partnerPrivate/<puid>: lifetimeSales (admin display, includes orders still
 *     inside the return window) and unlockedSales (only orders past it: what
 *     the rules, the tier and the unlocks use).
 *   partners/<puid>: unitsSold, earnedTotal, familySavings and partnerView
 *     (tier, silverGrams, perksUnlocked) from unlockedSales, plus viewsDueAt,
 *     when the next order leaves its window (the partner area asks for a
 *     refresh then). Never a sales value (spec decision 6).
 * Writes only when something changed; returns whether it wrote.
 */
export async function refreshPartnerTotals(
  db: admin.firestore.Firestore,
  puid: string,
  now: admin.firestore.Timestamp,
): Promise<boolean> {
  const partnerRef = db.collection('partners').doc(puid);
  const privateRef = db.collection('partnerPrivate').doc(puid);
  const settingsRef = db.collection('partnerSettings').doc('main');
  return db.runTransaction(async (tx) => {
    const [pSnap, privSnap, setSnap, eSnap, sSnap] = await Promise.all([
      tx.get(partnerRef),
      tx.get(privateRef),
      tx.get(settingsRef),
      tx.get(partnerRef.collection('earnings')),
      tx.get(privateRef.collection('orders')),
    ]);
    const partner = pSnap.data();
    if (!partner) return false;
    const rows = partnerRows(eSnap.docs, sSnap.docs);
    const { lifetimeSales, ...totals } = partnerTotals(rows);
    const { unlockedSales, nextUnlockMs } = partnerUnlocked(rows, now.toMillis());
    // Orders waiting for the admin's self-referral check (the admin list shows the count).
    const reviewPending = rows.filter((r) => r.review === 'pending' && r.state !== 'void').length;
    const raw = setSnap.exists ? (setSnap.data() as Record<string, unknown>) : null;
    const view = partnerView(unlockedSales, raw, partner.tierOverride);
    const priv = privSnap.data() || {};
    const dueMs = partner.viewsDueAt ? millis(partner.viewsDueAt) : null;
    const same =
      priv.lifetimeSales === lifetimeSales &&
      priv.unlockedSales === unlockedSales &&
      priv.reviewPending === reviewPending &&
      partner.lifetimeSales === undefined &&
      dueMs === nextUnlockMs &&
      (Object.keys(totals) as (keyof typeof totals)[]).every((k) => partner[k] === totals[k]) &&
      partner.tier === view.tier &&
      partner.silverGrams === view.silverGrams &&
      JSON.stringify(partner.perksUnlocked) === JSON.stringify(view.perksUnlocked);
    if (same) return false;
    tx.set(privateRef, { lifetimeSales, unlockedSales, reviewPending, totalsAt: now }, { merge: true });
    tx.update(partnerRef, {
      ...totals,
      ...view,
      viewsDueAt: nextUnlockMs === null ? null : admin.firestore.Timestamp.fromMillis(nextUnlockMs),
      lifetimeSales: admin.firestore.FieldValue.delete(),
      totalsAt: now,
    });
    return true;
  });
}

/**
 * The admin's decision on a commission held for a self-referral check:
 *   'pay'  review 'cleared': it unlocks and is paid like any other.
 *   'own'  the partner's own order: family, amount 0, rate 0, no sales towards
 *          unlocks. Final: a later reconcile never credits it again.
 * Only an earning still 'pending' can be decided. Returns whether it changed.
 */
/**
 * Admin: a partner who signs in with the coupon code as user ID and a
 * password (client ask 2026-12-08). Firebase Auth needs an email, so one is
 * made from the code (<code>@partner.iconoiq.com, never mailed). 'create'
 * makes the login and the approved partner with the admin's percentages;
 * 'password' sets a new password for such a partner. Exported for tests.
 */
export const PARTNER_LOGIN_DOMAIN = 'partner.iconoiq.com';
export async function partnerAccount(
  auth: Pick<admin.auth.Auth, 'createUser' | 'updateUser' | 'getUser'>,
  db: admin.firestore.Firestore,
  body: Record<string, any>,
  adminUid: string,
  now: admin.firestore.Timestamp,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const password = String(body.password || '');
  if (password.length < 8 || password.length > 64) return { status: 400, body: { error: 'Password: 8 to 64 characters.' } };
  if (body.op === 'password') {
    const uid = String(body.uid || '');
    if (!/^[\w-]{1,128}$/.test(uid)) return { status: 400, body: { error: 'invalid uid' } };
    const p = (await db.collection('partners').doc(uid).get()).data();
    if (!p || p.codeLogin !== true) return { status: 400, body: { error: 'This partner does not sign in with a code.' } };
    await auth.updateUser(uid, { password });
    return { status: 200, body: { ok: true } };
  }
  if (body.op !== 'create') return { status: 400, body: { error: 'op must be create|password' } };
  const code = String(body.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/.test(code)) return { status: 400, body: { error: 'Coupon code: 4 to 16 letters and numbers.' } };
  const pct = (v: unknown) => {
    const n = Math.round(Number(v) * 100) / 100;
    return Number.isFinite(n) && n > 0 && n <= 90 ? n : null;
  };
  const customerPercent = pct(body.customerPercent);
  const commissionPercent = pct(body.commissionPercent);
  if (customerPercent === null || commissionPercent === null) return { status: 400, body: { error: 'Percentages: above 0 and up to 90.' } };
  const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const name = text(body.name, 60);
  const phone = text(body.phone, 16);
  const city = text(body.city, 60);
  const state = text(body.state, 40);
  if (name.length < 2) return { status: 400, body: { error: 'Enter the partner name.' } };
  if (phone && !/^[+]?[0-9][0-9 ]{9,14}$/.test(phone)) return { status: 400, body: { error: 'Enter a valid phone number.' } };
  const [codeSnap, couponSnap] = await Promise.all([
    db.collection('partnerCodes').doc(code).get(),
    db.collection('coupons').where('code', '==', code).limit(1).get(),
  ]);
  if (codeSnap.exists) return { status: 409, body: { error: 'Another partner has this code.' } };
  if (!couponSnap.empty) return { status: 409, body: { error: 'A store coupon has this code.' } };
  const email = `${code.toLowerCase()}@${PARTNER_LOGIN_DOMAIN}`;
  let uid: string;
  try {
    uid = (await auth.createUser({ email, password, displayName: name })).uid;
  } catch (err: any) {
    if (err?.code === 'auth/email-already-exists') return { status: 409, body: { error: 'A login for this code already exists.' } };
    throw err;
  }
  await db.runTransaction(async (batch) => {
  batch.set(db.collection('users').doc(uid), { uid, email, username: name, role: 'user', ...(phone ? { phone } : {}), createdAt: now, updatedAt: now }, { merge: true });
  batch.set(db.collection('partners').doc(uid), {
    uid, name, business: text(body.business, 80), phone, city, state,
    status: 'approved', code, tier: 'silver', codeLogin: true, customerPercent, commissionPercent,
    appliedAt: now, approvedAt: now, reviewedAt: now, reviewedBy: adminUid, reviewNote: '', updatedAt: now,
  });
  batch.set(db.collection('partnerCodes').doc(code), { uid, active: true, customerPercent, updatedAt: now });
  });
  return { status: 200, body: { ok: true, uid } };
}

export async function reviewPartnerEarning(
  db: admin.firestore.Firestore,
  puid: string,
  rzp: string,
  decision: 'pay' | 'own',
  adminUid: string,
  now: admin.firestore.Timestamp,
): Promise<boolean> {
  const ref = db.collection('partners').doc(puid).collection('earnings').doc(rzp);
  const privRef = db.collection('partnerPrivate').doc(puid).collection('orders').doc(rzp);
  const done = await db.runTransaction(async (tx) => {
    const e = (await tx.get(ref)).data();
    if (!e || e.review !== 'pending') return false;
    tx.update(ref, decision === 'own' ? { review: 'own', family: true, amount: 0, rate: 0, reviewedAt: now } : { review: 'cleared', reviewedAt: now });
    tx.set(privRef, { reviewedBy: adminUid, reviewedAt: now, reviewDecision: decision }, { merge: true });
    return true;
  });
  if (done) await refreshPartnerTotals(db, puid, now);
  return done;
}

/**
 * Release points/cashback reserved by checkouts that were never paid: the
 * customer closed the payment window (`razorpayOrderId` given), or the
 * 30-minute hold ran out. Razorpay is asked first: a paid order's hold is
 * confirmed instead, and one with a payment still on its way is kept.
 */
export async function releaseHolds(
  db: admin.firestore.Firestore,
  uid: string,
  razorpayOrderId?: string,
): Promise<{ released: string[]; confirmed: string[]; kept: string[] }> {
  const out = { released: [] as string[], confirmed: [] as string[], kept: [] as string[] };
  const snap = await db.collection('users').doc(uid).collection('rewardLedger').get();
  const nowMs = Date.now();
  const byOrder = new Map<string, admin.firestore.QueryDocumentSnapshot[]>();
  for (const doc of snap.docs) {
    const d = doc.data();
    if (d.kind !== 'spend' || d.status !== 'active' || d.hold !== true) continue;
    const rzp = String(d.razorpayOrderId || '');
    if (!rzp) continue;
    if (razorpayOrderId ? rzp !== razorpayOrderId : millis(d.holdUntil) > nowMs) continue;
    byOrder.set(rzp, [...(byOrder.get(rzp) || []), doc]);
  }
  for (const [rzp, docs] of byOrder) {
    if (rzp.startsWith('upi_')) continue; // UPI checkouts never reserve points (api/create-order.ts)
    const { state, order } = await paymentState(rzp);
    const now = admin.firestore.Timestamp.now();
    if (state === 'paid') {
      const record = await db.collection('payments').doc(rzp).get();
      if (!record.exists) await writePaymentRecord(db, rzp, order);
      await Promise.all(docs.map((d) => d.ref.update({ hold: false, confirmedAt: now })));
      out.confirmed.push(rzp);
    } else if (state === 'waiting') {
      out.kept.push(rzp);
    } else {
      await Promise.all(
        docs.map((d) => d.ref.update({ status: 'void', voidedAt: now, voidedBy: 'server', voidReason: RELEASED })),
      );
      out.released.push(rzp);
    }
  }
  return out;
}

// ── Scratch & Win ─────────────────────────────────────────────────────────────

const scratchRefs = (db: admin.firestore.Firestore, uid: string, rzp: string) => ({
  card: db.collection('users').doc(uid).collection('scratchCards').doc(rzp),
  prize: db.collection('users').doc(uid).collection('rewardLedger').doc(`scratch_${rzp}`),
  earn: db.collection('users').doc(uid).collection('rewardLedger').doc(`earn_${rzp}`),
  order: db.collection('orders').doc(rzp),
  payment: db.collection('payments').doc(rzp),
});

/** siteSettings/scratchWin, and when its switch was last turned on (0 when unknown). */
async function loadScratchSettings(
  db: admin.firestore.Firestore,
): Promise<{ scratch: ScratchWinSettings; enabledAtMs: number }> {
  const snap = await db.collection('siteSettings').doc('scratchWin').get();
  const raw = snap.exists ? snap.data() : undefined;
  return { scratch: normaliseScratchSettings(raw as Partial<ScratchWinSettings> | undefined), enabledAtMs: millis(raw?.enabledAt) };
}

/** siteSettings/coinGift, and when its switch was last turned on (0 when unknown). */
async function loadCoinSettings(db: admin.firestore.Firestore): Promise<{ coin: CoinGiftSettings; enabledAtMs: number }> {
  const snap = await db.collection('siteSettings').doc('coinGift').get();
  const raw = snap.exists ? snap.data() : undefined;
  return { coin: normaliseCoinSettings(raw as Partial<CoinGiftSettings> | undefined), enabledAtMs: millis(raw?.enabledAt) };
}

type StoredCoin = CoinGiftRecord & Record<string, any>;

const readCoinRecord = (raw: any): StoredCoin | null =>
  raw && (raw.type === 'silver' || raw.type === 'gold') ? (raw as StoredCoin) : null;

/** What the order pages show of a payment's coin (orders/<rzp>.coinGift). */
function coinMirror(g: StoredCoin | null) {
  if (!g) return null;
  return {
    type: g.type,
    seq: whole(g.seq),
    status: g.status === 'void' ? 'void' : 'active',
    ...(g.revealedAt ? { revealedAt: g.revealedAt } : {}),
  };
}

const sameCoinMirror = (a: ReturnType<typeof coinMirror>, b: any) =>
  a === null
    ? b == null
    : !!b && b.type === a.type && whole(b.seq) === a.seq && b.status === a.status && millis(b.revealedAt) === millis(a.revealedAt);

/**
 * The Lakshmi coin card of a paid order (spec docs/specs/lakshmi-coin-gift.md).
 * payments/<rzp>.coinGift is the shop's record (server-only); orders/<rzp>.coinGift
 * mirrors it for the order pages and is overwritten if anything else wrote it.
 * The customer's coin orders are counted inside the transaction, so two orders
 * reconciled at the same moment cannot both get the same coin number.
 */
async function reconcileCoinGift(db: admin.firestore.Firestore, uid: string, rzp: string): Promise<string[]> {
  const { coin, enabledAtMs } = await loadCoinSettings(db);
  const orderRef = db.collection('orders').doc(rzp);
  const payRef = db.collection('payments').doc(rzp);
  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    const paySnap = await tx.get(payRef);
    const order = orderSnap.data();
    const pay = paySnap.data();
    if (!order || order.userId !== uid || !pay || pay.uid !== uid) return [];
    const ended = ENDED_STATUSES.includes(String(order.status || ''));
    const existing = readCoinRecord(pay.coinGift);
    // Goods before coupons; a payment from before the rw_sub note falls back to its earn base.
    const goodsRupees = pay.subtotal != null ? money(pay.subtotal) : money(pay.base);
    const dealer = pay.dealer === true;
    const others: CoinSeen[] = [];
    if (!existing && coin.enabled && !ended && !dealer && goodsRupees >= coin.minOrder) {
      const mine = await tx.get(db.collection('payments').where('uid', '==', uid));
      for (const d of mine.docs) {
        const g = d.id === rzp ? null : readCoinRecord(d.data()?.coinGift);
        if (g?.status === 'active') others.push({ type: g.type, decidedAtMs: millis(g.decidedAt) });
      }
    }
    const plan = planCoinGift({
      settings: coin,
      gift: existing,
      goodsRupees,
      dealer,
      ended,
      paidAtMs: millis(pay.verifiedAt),
      enabledAtMs,
      others,
    });
    const now = admin.firestore.Timestamp.now();
    const changed: string[] = [];
    let gift = existing;
    if (plan.action === 'create') {
      gift = { type: plan.type, seq: plan.seq, status: 'active', decidedAt: now };
      tx.update(payRef, { coinGift: gift });
      changed.push(`coin:${plan.type}#${plan.seq}`);
    } else if (plan.action === 'void' && existing) {
      gift = { ...existing, status: 'void', voidedAt: now, voidedBy: 'server' };
      tx.update(payRef, { 'coinGift.status': 'void', 'coinGift.voidedAt': now, 'coinGift.voidedBy': 'server' });
      changed.push('coin:void');
    } else if (plan.action === 'restore' && existing) {
      const { voidedBy: _voidedBy, ...rest } = existing;
      gift = { ...rest, status: 'active', restoredAt: now } as StoredCoin;
      tx.update(payRef, {
        'coinGift.status': 'active',
        'coinGift.restoredAt': now,
        'coinGift.voidedBy': admin.firestore.FieldValue.delete(),
      });
      changed.push('coin:restore');
    }
    const want = coinMirror(gift);
    if (!sameCoinMirror(want, order.coinGift)) {
      tx.update(orderRef, { coinGift: want ?? admin.firestore.FieldValue.delete() });
      changed.push('order:coinGift');
    }
    return changed;
  });
}

/**
 * The customer scratched the coin card on screen: stamp revealedAt on the
 * payment and the order, so the card is not offered again. Idempotent.
 */
async function revealCoinGift(
  db: admin.firestore.Firestore,
  uid: string,
  rzp: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const orderRef = db.collection('orders').doc(rzp);
  const payRef = db.collection('payments').doc(rzp);
  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    const paySnap = await tx.get(payRef);
    const order = orderSnap.data();
    const pay = paySnap.data();
    const g = readCoinRecord(pay?.coinGift);
    if (!order || order.userId !== uid || !pay || pay.uid !== uid || !g) {
      return { status: 404, body: { error: 'coin_not_found' } };
    }
    const revealedAt = g.revealedAt || admin.firestore.Timestamp.now();
    if (!g.revealedAt) tx.update(payRef, { 'coinGift.revealedAt': revealedAt });
    const want = coinMirror({ ...g, revealedAt });
    if (!sameCoinMirror(want, order.coinGift)) tx.update(orderRef, { coinGift: want });
    return { status: 200, body: { ok: true, type: g.type, seq: whole(g.seq), status: g.status } };
  });
}

/**
 * Play & Win: the caller plays one game (spin wheel, slot or scratch; the game
 * is only how the answer is shown). `rzp` is an order's Razorpay id (that
 * order's one chance: the order and its payment must be the caller's) or
 * 'free' (one of today's free games, siteSettings/playWin.freePerDay, India
 * date). One transaction draws a prize and records
 * users/<uid>/playWins/<rzp | free-YYYYMMDD-n>. A code prize creates a
 * one-use coupon only the caller can redeem (coupons.ownerUid); a points
 * prize adds a spendable rewardLedger entry. Asking again for the same order,
 * or a free game with the same nonce, returns the stored result, never a
 * fresh draw.
 */
/**
 * What the slot machine can land on: listed, in-stock products with a photo,
 * read from the public catalog snapshot (one cached file, no Firestore reads),
 * with a Firestore fallback when the snapshot cannot be read.
 */
let slotCache: { at: number; list: SlotProduct[] } | null = null;
async function slotCandidates(db: admin.firestore.Firestore): Promise<SlotProduct[]> {
  if (slotCache && Date.now() - slotCache.at < 10 * 60_000) return slotCache.list;
  type Row = { id?: string; name?: string; price?: unknown; demo?: unknown; flags?: { isActive?: unknown }; inventory?: { stock?: unknown }; media?: { thumbnail?: unknown; images?: unknown } };
  let rows: Row[] | null = null;
  const base = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (base) {
    try {
      const resp = await fetch(`${base}/catalog/products.json`);
      if (resp.ok) rows = ((await resp.json()) as { products?: Row[] }).products || null;
    } catch (err) {
      console.warn('[notify-order] slot: catalog unavailable:', err instanceof Error ? err.message : err);
    }
  }
  if (!rows) {
    const snap = await db.collection('products').where('flags.isActive', '==', true).get();
    rows = snap.docs.map((x) => ({ id: x.id, ...(x.data() as Row) }));
  }
  const list: SlotProduct[] = [];
  for (const r of rows) {
    const image = typeof r.media?.thumbnail === 'string' && r.media.thumbnail ? r.media.thumbnail : Array.isArray(r.media?.images) && typeof r.media!.images[0] === 'string' ? (r.media!.images[0] as string) : '';
    const price = Number(r.price);
    if (!r.id || r.demo === true || r.flags?.isActive !== true || !image || !(Number(r.inventory?.stock) > 0) || !(price > 0)) continue;
    list.push({ id: r.id, name: String(r.name || 'Product').trim(), price, image });
  }
  slotCache = { at: Date.now(), list };
  return list;
}

export async function playWinChance(
  db: admin.firestore.Firestore,
  uid: string,
  rzp: string,
  gameIn: unknown,
  roll: (total: number) => number = (total) => randomInt(total),
  nonceIn: unknown = '',
): Promise<{ status: number; body: Record<string, unknown> }> {
  const settingsSnap = await db.collection('siteSettings').doc('playWin').get();
  const raw = settingsSnap.exists ? settingsSnap.data() : undefined;
  const s = normalisePlaySettings(raw as Partial<PlayWinSettings> | undefined);
  const enabledAtMs = millis(raw?.enabledAt);
  const game: PlayGame = PLAY_GAMES.includes(gameIn as PlayGame) && s.games[gameIn as PlayGame] ? (gameIn as PlayGame) : 'wheel';
  const plays = db.collection('users').doc(uid).collection('playWins');
  const couponRef = db.collection('coupons').doc();
  const free = rzp === 'free';
  const nonce = typeof nonceIn === 'string' && /^[\w-]{6,40}$/.test(nonceIn) ? nonceIn : '';
  if (free && !nonce) return { status: 400, body: { error: 'invalid_nonce' } };
  const reply = (id: string, d: admin.firestore.DocumentData) => ({
    status: 200,
    body: {
      ok: true,
      playId: id,
      orderNumber: String(d.orderNumber || ''),
      won: d.won === true,
      prizeIndex: typeof d.prizeIndex === 'number' ? d.prizeIndex : -1,
      prizeType: String(d.prizeType || ''),
      points: whole(d.points),
      label: String(d.label || ''),
      terms: String(d.terms || ''),
      couponCode: String(d.couponCode || ''),
      expiresAtMs: millis(d.expiresAt),
      giftStatus: String(d.giftStatus || ''),
      productId: String(d.productId || ''),
      productImage: String(d.productImage || ''),
      game: d.game,
    },
  });
  // The slot machine gives only products (client ask 2026-12-10): read what it can land on before the transaction.
  const slotProducts = game === 'slot' ? await slotCandidates(db) : [];
  return db.runTransaction(async (tx) => {
    const nowMs = Date.now();
    let playRef: admin.firestore.DocumentReference;
    let orderNumber: string;
    let pointsUnlockAt: admin.firestore.Timestamp | null = null;
    if (free) {
      if (!s.enabled || s.freePerDay < 1) return { status: 409, body: { error: 'no_chance' } };
      const refs = freePlayIds(playDayKey(nowMs), s.freePerDay).map((id) => plays.doc(id));
      const snaps = await tx.getAll(...refs);
      const same = snaps.find((x) => x.exists && x.data()?.nonce === nonce);
      if (same) return reply(same.id, same.data()!);
      const slot = snaps.findIndex((x) => !x.exists);
      if (slot < 0) return { status: 409, body: { error: 'daily_limit' } };
      playRef = refs[slot];
      orderNumber = 'Free game';
    } else {
      playRef = plays.doc(rzp);
      const playSnap = await tx.get(playRef);
      if (playSnap.exists) return reply(playRef.id, playSnap.data()!);
      const orderSnap = await tx.get(db.collection('orders').doc(rzp));
      const paySnap = await tx.get(db.collection('payments').doc(rzp));
      const order = orderSnap.data();
      const pay = paySnap.data();
      if (!order || order.userId !== uid) return { status: 404, body: { error: 'order_not_found' } };
      const open = playChanceOpen({
        s,
        status: String(order.status || ''),
        paid: !!pay && pay.uid === uid,
        dealer: pay?.dealer === true,
        amountRupees: whole(pay?.amountPaise) / 100,
        orderedAtMs: millis(order.createdAt),
        enabledAtMs,
        nowMs,
      });
      if (!open) return { status: 409, body: { error: 'no_chance' } };
      orderNumber = String(order.orderId || rzp).slice(0, 40);
      // Points from an order's game unlock like the order's earned points (after the return window).
      const rw = await tx.get(db.collection('siteSettings').doc('rewards'));
      const unlockDays = normaliseRewardSettings(rw.exists ? (rw.data() as Partial<RewardSettings>) : null).unlockDays;
      pointsUnlockAt = admin.firestore.Timestamp.fromMillis(unlockAtMs(nowMs, order.deliveredAt, unlockDays));
    }
    const now = admin.firestore.Timestamp.now();
    if (game === 'slot') {
      const k = drawSlotProduct(s, slotProducts, roll);
      const won = k >= 0 ? slotProducts[k] : null;
      const slotRecord: Record<string, unknown> = {
        orderId: free ? playRef.id : rzp,
        orderNumber,
        game,
        won: !!won,
        prizeIndex: -1,
        prizeType: won ? 'gift' : '',
        points: 0,
        label: won ? won.name.slice(0, 80) : '',
        terms: won ? slotPrizeTerms(s) : '',
        couponCode: '',
        playedAt: now,
        ...(won
          ? {
              productId: won.id,
              productImage: won.image,
              productPrice: won.price,
              giftStatus: 'unclaimed',
              expiresAt: admin.firestore.Timestamp.fromMillis(nowMs + s.slotClaimDays * 86_400_000),
            }
          : {}),
        ...(free ? { nonce } : {}),
      };
      tx.create(playRef, slotRecord);
      return reply(playRef.id, slotRecord);
    }
    const total = playTotalWeight(s);
    const index = total > 0 ? drawPlayPrize(s, roll(total)) : -1;
    const p = index >= 0 ? s.prizes[index] : null;
    const record: Record<string, unknown> = {
      orderId: free ? playRef.id : rzp,
      orderNumber,
      game,
      won: !!p,
      prizeIndex: index,
      prizeType: p ? p.type : '',
      points: p?.type === 'points' ? p.value : 0,
      label: p ? playPrizeLabel(p) : '',
      terms: p ? playPrizeTerms(p) : '',
      couponCode: '',
      playedAt: now,
      ...(free ? { nonce } : {}),
    };
    if (p?.type === 'points') {
      tx.create(db.collection('users').doc(uid).collection('rewardLedger').doc(`play_${playRef.id}`), {
        currency: 'points',
        amount: p.value,
        kind: 'adjust',
        source: 'play-win',
        status: 'active',
        unlockAt: pointsUnlockAt || now,
        ...(free ? {} : { razorpayOrderId: rzp }),
        note: free ? 'Play & Win prize, free game' : `Play & Win prize, order ${orderNumber}`,
        createdAt: now,
        createdBy: 'server',
      });
    } else if (p?.type === 'gift') {
      // A real item: nothing to issue now. The winner claims it with an address (play-gift-claim).
      record.giftStatus = 'unclaimed';
      record.expiresAt = admin.firestore.Timestamp.fromMillis(nowMs + p.validDays * 86_400_000);
    } else if (p) {
      const code = playCouponCode(Array.from({ length: 6 }, () => randomInt(1 << 30)));
      const expiresAt = admin.firestore.Timestamp.fromMillis(nowMs + p.validDays * 86_400_000);
      tx.create(couponRef, {
        code,
        description: free ? 'Play & Win prize, free game' : `Play & Win prize, order ${orderNumber}`,
        type: p.type,
        value: p.value,
        minOrderValue: p.minOrder,
        maxDiscount: p.maxDiscount,
        maxUses: 1,
        usedCount: 0,
        perUserLimit: 1,
        validFrom: now,
        validTo: expiresAt,
        active: true,
        showInBanner: false,
        applicableCategories: [],
        applicableSubcategories: [],
        firstOrderOnly: false,
        ownerUid: uid,
        source: 'play-win',
        orderId: free ? playRef.id : rzp,
        createdAt: now,
        updatedAt: now,
      });
      record.couponCode = code;
      record.couponId = couponRef.id;
      record.expiresAt = expiresAt;
    }
    tx.create(playRef, record);
    return reply(playRef.id, record);
  });
}

/**
 * An order's bonus game must not outlive the order: when it is cancelled,
 * returned or refunded, its points are voided, an unused prize code is switched
 * off and an unclaimed gift is closed. Free daily games are not tied to orders.
 */
async function voidPlayPrize(
  db: admin.firestore.Firestore,
  uid: string,
  rzp: string,
  status: string,
  now: admin.firestore.Timestamp,
): Promise<string[]> {
  const playRef = db.collection('users').doc(uid).collection('playWins').doc(rzp);
  const pointsRef = db.collection('users').doc(uid).collection('rewardLedger').doc(`play_${rzp}`);
  return db.runTransaction(async (tx) => {
    const play = await tx.get(playRef);
    const pts = await tx.get(pointsRef);
    const d = play.data();
    if (!d || d.won !== true) return [];
    const couponRef = typeof d.couponId === 'string' && d.couponId ? db.collection('coupons').doc(d.couponId) : null;
    const coupon = couponRef ? await tx.get(couponRef) : null;
    // A gift claimed but not yet shipped is closed too, so no coin goes out for a cancelled order.
    const claimRef = db.collection('playGiftClaims').doc(`${uid}_${rzp}`);
    const openClaim = d.giftStatus === 'claimed' || d.giftStatus === 'approved';
    const claim = openClaim ? await tx.get(claimRef) : null;
    const out: string[] = [];
    const reason = `order-${status}`;
    if (pts.exists && pts.data()?.status === 'active') {
      tx.update(pointsRef, { status: 'void', voidedAt: now, voidedBy: 'server', voidReason: reason });
      out.push(`${pointsRef.id}:void`);
    }
    const c = coupon?.data();
    if (couponRef && c && c.active === true && whole(c.usedCount) === 0) {
      tx.update(couponRef, { active: false, voidReason: reason, updatedAt: now });
      out.push(`coupon:${couponRef.id}:off`);
    }
    if (d.giftStatus === 'unclaimed' || openClaim) {
      tx.update(playRef, { giftStatus: 'rejected', giftNote: 'The order was cancelled' });
      out.push(`playWins/${rzp}:gift-closed`);
    }
    const cs = claim?.data()?.status;
    if (claim?.exists && (cs === 'claimed' || cs === 'approved')) {
      tx.update(claimRef, { status: 'rejected', rejectedAt: now, rejectedBy: 'server', reason: 'The order was cancelled' });
      out.push(`playGiftClaims/${claimRef.id}:rejected`);
    }
    return out;
  });
}

// ── Play & Win gifts ─────────────────────────────────────────────────────────
// A won gift (a silver coin) is claimed by the winner with a delivery address:
// users/<uid>/playWins/<playId>.giftStatus goes unclaimed → claimed and a
// playGiftClaims/<uid>_<playId> record is made for the admins (pushed to their
// phones). An admin approves, marks it shipped, or rejects it with a reason.

const PLAY_ID = /^[\w-]{1,128}$/;

/** The winner's claim: their own unclaimed, unexpired gift, plus where to send it. */
export async function claimPlayGift(
  db: admin.firestore.Firestore,
  uid: string,
  playId: string,
  addressIn: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!PLAY_ID.test(playId)) return { status: 400, body: { error: 'invalid_play' } };
  const checked = checkGiftAddress(addressIn);
  if (checked.ok !== true) return { status: 400, body: { error: (checked as { error: string }).error } };
  const address = (checked as { address: PlayGiftAddress }).address;
  const playRef = db.collection('users').doc(uid).collection('playWins').doc(playId);
  const claimRef = db.collection('playGiftClaims').doc(`${uid}_${playId}`);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(playRef);
    const d = snap.data();
    if (!d || d.won !== true || d.prizeType !== 'gift') return { status: 404, body: { error: 'gift_not_found' } };
    if (d.giftStatus !== 'unclaimed') return { status: 409, body: { error: 'already_claimed', giftStatus: d.giftStatus } };
    if (millis(d.expiresAt) > 0 && millis(d.expiresAt) < Date.now()) return { status: 409, body: { error: 'claim_expired' } };
    const now = admin.firestore.Timestamp.now();
    tx.update(playRef, { giftStatus: 'claimed', claimedAt: now });
    tx.create(claimRef, {
      uid,
      playId,
      label: String(d.label || 'Gift'),
      ...(typeof d.productId === 'string' && d.productId ? { productId: d.productId, productImage: String(d.productImage || '') } : {}),
      orderNumber: String(d.orderNumber || ''),
      wonAt: d.playedAt || now,
      address,
      status: 'claimed',
      claimedAt: now,
    });
    return { status: 200, body: { ok: true, giftStatus: 'claimed', label: String(d.label || 'Gift'), name: address.name } };
  });
  if (result.status === 200) {
    // Best effort: the claim is saved even when no admin phone takes the push.
    try {
      const tokens = await tokensForRole(db, 'admin');
      if (tokens.length) {
        await admin.messaging().sendEachForMulticast({
          tokens,
          data: {
            title: 'Play & Win gift claimed',
            body: `${result.body.name} claimed ${result.body.label}. Check the address and approve it.`,
            tag: `play-gift-${playId}`,
            url: '/admin/commerce-settings?tab=play',
          },
        });
      }
    } catch (err) {
      console.error('[notify-order] play gift push failed:', err instanceof Error ? err.message : err);
    }
  }
  return result;
}

/** An admin's step on a gift claim: approve, shipped (with an optional tracking note) or reject (with a reason). */
export async function reviewPlayGift(
  db: admin.firestore.Firestore,
  adminUid: string,
  claimId: string,
  decision: unknown,
  noteIn: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!PLAY_ID.test(claimId)) return { status: 400, body: { error: 'invalid_claim' } };
  if (decision !== 'approve' && decision !== 'shipped' && decision !== 'reject') {
    return { status: 400, body: { error: 'decision must be approve|shipped|reject' } };
  }
  const note = String(noteIn || '').trim().slice(0, 200);
  const claimRef = db.collection('playGiftClaims').doc(claimId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(claimRef);
    const c = snap.data();
    if (!c) return { status: 404, body: { error: 'claim_not_found' } };
    const from = String(c.status || '');
    const allowed =
      (decision === 'approve' && from === 'claimed') ||
      (decision === 'shipped' && (from === 'claimed' || from === 'approved')) ||
      (decision === 'reject' && (from === 'claimed' || from === 'approved'));
    if (!allowed) return { status: 409, body: { error: `This gift is already ${from}.`, state: from } };
    const to = decision === 'approve' ? 'approved' : decision === 'shipped' ? 'shipped' : 'rejected';
    const now = admin.firestore.Timestamp.now();
    const step = { status: to, [`${to}At`]: now, [`${to}By`]: adminUid, ...(note ? { [to === 'rejected' ? 'reason' : 'note']: note } : {}) };
    tx.update(claimRef, step);
    tx.update(db.collection('users').doc(String(c.uid)).collection('playWins').doc(String(c.playId)), {
      giftStatus: to,
      ...(note ? { giftNote: note } : {}),
    });
    return { status: 200, body: { ok: true, state: to } };
  });
}

/**
 * Give, cancel or restore an order's scratch card, and keep a won prize in
 * line with the order (see planScratchReconcile). One transaction that also
 * re-reads the order, so a scratch racing a status change cannot leave an
 * active prize on an ended order. A payment gets one card ever
 * (payments/<rzp>.scratchCardGivenAt), so a card deleted by hand never comes
 * back for a fresh draw. Dealer-priced orders (payments/<rzp>.dealer) never
 * get a card.
 */
async function reconcileScratchCard(
  db: admin.firestore.Firestore,
  uid: string,
  rzp: string,
  payment: PaymentRecord,
  rewards: RewardSettings,
): Promise<string[]> {
  const refs = scratchRefs(db, uid, rzp);
  const { scratch, enabledAtMs } = await loadScratchSettings(db);
  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(refs.order);
    const cardSnap = await tx.get(refs.card);
    const prizeSnap = await tx.get(refs.prize);
    const earnSnap = await tx.get(refs.earn);
    const paymentSnap = await tx.get(refs.payment);
    const order = orderSnap.data();
    if (!order || order.userId !== uid) return [];
    const status = String(order.status || '');
    const ended = ENDED_STATUSES.includes(status);
    const now = admin.firestore.Timestamp.now();
    const c = cardSnap.data();
    const p = prizeSnap.data();
    // One card per payment ever, and none for dealer-priced orders (no stacking).
    const give =
      c || paymentSnap.data()?.scratchCardGivenAt || paymentSnap.data()?.dealer === true
        ? null
        : scratchCardEligible({
            status,
            amountRupees: whole(payment.amountPaise) / 100,
            scratch,
            rewardsEnabled: rewards.enabled,
            deliveredAtMs: millis(order.deliveredAt),
            enabledAtMs,
            nowMs: now.toMillis(),
          });
    const plan = planScratchReconcile({
      status,
      ended,
      reachedCustomer: status === 'delivered' || isReturnOpen(order),
      card: c ? { status: c.status, points: whole(c.points), prizeState: c.prizeState, voidedBy: c.voidedBy } : null,
      prize: p ? { status: p.status === 'void' ? 'void' : 'active', held: p.held === true, voidedBy: p.voidedBy } : null,
      give,
    });
    const changed: string[] = [];
    const id = `scratchCards/${rzp}`;
    if (plan.card === 'create' && give) {
      // The prize unlocks with the order's earned points, or as they would have.
      const earnUnlockAt = earnSnap.data()?.unlockAt;
      tx.create(refs.card, {
        orderId: rzp,
        // The display number is written by the customer's browser: kept short.
        orderNumber: String(order.orderId || rzp).slice(0, 40),
        orderAmount: whole(payment.amountPaise) / 100,
        status: 'new',
        createdAt: now,
        deliveredAt: admin.firestore.Timestamp.fromMillis(give.anchorMs),
        expiresAt: admin.firestore.Timestamp.fromMillis(give.expiresAtMs),
        unlockAt:
          millis(earnUnlockAt) > 0
            ? earnUnlockAt
            : admin.firestore.Timestamp.fromMillis(unlockAtMs(now.toMillis(), order.deliveredAt, rewards.unlockDays)),
        createdBy: 'server',
      });
      tx.set(refs.payment, { scratchCardGivenAt: now }, { merge: true });
      changed.push(id);
    } else if (plan.card === 'void') {
      tx.update(refs.card, { status: 'void', voidedAt: now, voidedBy: 'server', voidReason: `order-${status}` });
      changed.push(`${id}:void`);
    } else if (plan.card === 'restore') {
      const clear = admin.firestore.FieldValue.delete();
      tx.update(refs.card, { status: 'new', restoredAt: now, voidedAt: clear, voidedBy: clear, voidReason: clear });
      changed.push(`${id}:restore`);
    }
    if (plan.prize === 'void') {
      tx.update(refs.prize, { status: 'void', voidedAt: now, voidedBy: 'server', voidReason: `order-${status}` });
    } else if (plan.prize === 'restore') {
      tx.update(refs.prize, { status: 'active', held: status !== 'delivered', restoredAt: now });
    } else if (plan.prize === 'hold' || plan.prize === 'release') {
      tx.update(refs.prize, { held: plan.prize === 'hold' });
    }
    if (plan.prize) changed.push(`${id}:prize-${plan.prize}`);
    if (plan.prizeState) {
      tx.update(refs.card, { prizeState: plan.prizeState });
      changed.push(`${id}:prize-state`);
    }
    return changed;
  });
}

type ScratchReply = { status: 200 | 404 | 409; body: Record<string, unknown> };

/**
 * Scratch one of the caller's cards: the server draws the prize. One
 * transaction reads the card, its order and its prize entry; the draw happens
 * inside it, so a retried transaction draws again and only one draw is ever
 * committed. The answer is sent after the commit, so it cannot be peeked at
 * and abandoned. Scratching an already scratched card returns its prize.
 * Works while Scratch & Win is off: cards already given stay scratchable.
 */
export async function scratchCard(
  db: admin.firestore.Firestore,
  uid: string,
  cardId: string,
  roll: (total: number) => number = (total) => randomInt(total),
): Promise<ScratchReply> {
  const refs = scratchRefs(db, uid, cardId);
  const { scratch } = await loadScratchSettings(db);
  return db.runTransaction(async (tx): Promise<ScratchReply> => {
    const cardSnap = await tx.get(refs.card);
    const orderSnap = await tx.get(refs.order);
    const prizeSnap = await tx.get(refs.prize);
    const c = cardSnap.data();
    if (!c) return { status: 404, body: { error: 'card_not_found' } };
    const reply = (d: admin.firestore.DocumentData): ScratchReply => ({
      status: 200,
      body: {
        ok: true,
        points: whole(d.points),
        held: d.prizeState === 'held',
        // 'void' when the prize was taken back (the order ended), so the page doesn't say it is in the wallet.
        prizeState: d.prizeState ?? null,
        unlockAtMs: millis(d.unlockAt),
        scratchedAtMs: millis(d.scratchedAt),
      },
    });
    if (c.status === 'scratched') return reply(c);
    if (c.status !== 'new') return { status: 409, body: { error: 'card_void', reason: c.voidReason || '' } };
    const now = admin.firestore.Timestamp.now();
    if (millis(c.expiresAt) <= now.toMillis()) return { status: 409, body: { error: 'card_expired' } };

    const order = orderSnap.data();
    const status = String(order?.status || '');
    if (!order || order.userId !== uid || ENDED_STATUSES.includes(status)) {
      const reason = !order ? 'order-missing' : order.userId !== uid ? 'order-not-yours' : `order-${status}`;
      tx.update(refs.card, { status: 'void', voidedAt: now, voidedBy: 'server', voidReason: reason });
      return { status: 409, body: { error: 'card_void', reason } };
    }

    const held = status !== 'delivered';
    const existing = prizeSnap.data();
    const total = scratchTotalWeight(scratch);
    // A prize entry without a scratched card should never exist; if one does, keep it rather than draw again.
    const points = existing ? whole(existing.amount) : total > 0 ? drawScratchPrize(scratch, roll(total)) : 0;
    if (points > 0 && !existing) {
      tx.create(refs.prize, {
        currency: 'points',
        amount: points,
        kind: 'earn',
        source: 'scratch',
        status: 'active',
        held,
        unlockAt: c.unlockAt,
        orderId: cardId,
        razorpayOrderId: cardId,
        note: `Scratch card prize, order ${c.orderNumber || cardId}`,
        createdAt: now,
        createdBy: 'server',
      });
    }
    const update: Record<string, unknown> = { status: 'scratched', points, scratchedAt: now };
    if (points > 0) update.prizeState = existing?.status === 'void' ? 'void' : held ? 'held' : 'active';
    tx.update(refs.card, update);
    return reply({ ...c, ...update });
  });
}

function setCors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function getBearerToken(req: VercelRequest) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return '';
  return header.slice('Bearer '.length).trim();
}

async function tokensForUid(db: admin.firestore.Firestore, uid: string): Promise<string[]> {
  const snap = await db.collection('userTokens').where('uid', '==', uid).get();
  return snap.docs.map((d) => String(d.data().token || d.id || '')).filter(Boolean);
}

async function tokensForRole(db: admin.firestore.Firestore, role: string): Promise<string[]> {
  const usersSnap = await db.collection('users').where('role', '==', role).get();
  const uids = usersSnap.docs.map((u) => u.id);
  if (!uids.length) return [];
  const all: string[] = [];
  // Firestore 'in' supports up to 30 values per query.
  for (let i = 0; i < uids.length; i += 30) {
    const chunk = uids.slice(i, i + 30);
    const tokSnap = await db
      .collection('userTokens')
      .where('uid', 'in', chunk)
      .get();
    tokSnap.docs.forEach((d) => {
      const t = String(d.data().token || d.id || '');
      if (t) all.push(t);
    });
  }
  return all;
}

// ── Manual UPI payments ──────────────────────────────────────────────────────
// manualPayments/<upi_...> is written by api/create-order.ts when the shop's
// payment switch is on UPI. The customer adds the UTR and a screenshot
// (upi-claim); an admin approves or rejects it (review-upi-payment). Approval
// writes payments/<id> from the server's own notes, the same record a verified
// Razorpay payment gets, so points, partner credit and coin cards follow.

const UTR = /^[A-Za-z0-9]{8,30}$/;

/** The customer's proof: the UTR and a screenshot they uploaded to their own payments/ folder. */
export async function claimUpiPayment(
  db: admin.firestore.Firestore,
  callerUid: string,
  id: string,
  utrRaw: unknown,
  screenshotRaw: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const utr = String(utrRaw || '').replace(/\s+/g, '').toUpperCase();
  const screenshot = String(screenshotRaw || '');
  const base = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (!UTR.test(utr)) return { status: 400, body: { error: 'Enter the 12-digit UTR / transaction ID from your UPI app.' } };
  if (!base || !screenshot.startsWith(`${base}/payments/${callerUid}/`) || screenshot.length > 400) {
    return { status: 400, body: { error: 'Upload the payment screenshot again.' } };
  }
  const ref = db.collection('manualPayments').doc(id);
  const dup = await db.collection('manualPayments').where('utr', '==', utr).limit(3).get();
  const duplicateOf = dup.docs.map((d) => d.id).filter((other) => other !== id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const p = snap.data();
    if (!snap.exists || !p || p.uid !== callerUid) return { status: 404, body: { error: 'Payment request not found.' } };
    if (p.status === 'approved' || p.status === 'rejected') return { status: 409, body: { error: 'This payment was already checked.' } };
    tx.update(ref, {
      utr,
      screenshotUrl: screenshot,
      status: 'submitted',
      submittedAt: admin.firestore.Timestamp.now(),
      ...(duplicateOf.length ? { duplicateUtrOf: duplicateOf } : {}),
    });
    return { status: 200, body: { ok: true, duplicateUtr: duplicateOf.length > 0 } };
  });
}

/** An admin's decision on a UPI payment. Approve = paid; reject = not paid (the shop then cancels the order). */
export async function reviewUpiPayment(
  db: admin.firestore.Firestore,
  adminUid: string,
  id: string,
  decision: 'approve' | 'reject',
  reasonRaw: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const ref = db.collection('manualPayments').doc(id);
  const orderRef = db.collection('orders').doc(id);
  const paymentRef = db.collection('payments').doc(id);
  const reason = String(reasonRaw || '').trim().slice(0, 300);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const orderSnap = await tx.get(orderRef);
    const p = snap.data();
    if (!snap.exists || !p) return { status: 404, body: { error: 'Payment request not found.' } };
    if (p.status === 'approved' || p.status === 'rejected') {
      return { status: 409, body: { error: `This payment was already ${p.status}.`, state: p.status } };
    }
    const order = orderSnap.data();
    if (order && order.userId !== p.uid) return { status: 409, body: { error: 'The order belongs to another customer.' } };
    const now = admin.firestore.Timestamp.now();
    const state = decision === 'approve' ? 'approved' : 'rejected';
    const review = { status: state, at: now, by: adminUid, ...(reason ? { reason } : {}) };
    tx.update(ref, { status: state, reviewedAt: now, reviewedBy: adminUid, ...(reason ? { reason } : {}) });
    if (decision === 'approve') {
      const notes = (p.notes || {}) as Record<string, string>;
      tx.set(
        paymentRef,
        {
          uid: p.uid,
          razorpayOrderId: id,
          amountPaise: whole(p.amountPaise),
          base: money(notes.rw_base),
          points: 0,
          pointsValue: 0,
          cashback: 0,
          cartHash: String(notes.rw_cart || ''),
          ...(notes.rw_sub != null && String(notes.rw_sub) !== '' ? { subtotal: money(notes.rw_sub) } : {}),
          ...(notes.rw_dealer === '1' ? { dealer: true, regularSubtotal: money(notes.rw_regular) } : {}),
          ...partnerFieldsFromNote(notes.rw_partner),
          method: 'upi',
          upiUtr: String(p.utr || ''),
          status: 'verified',
          verifiedAt: now,
          verifiedBy: adminUid,
          source: 'upi-manual',
        },
        { merge: true },
      );
    }
    if (order) {
      tx.update(orderRef, {
        paymentStatus: decision === 'approve' ? 'paid' : 'failed',
        ...(decision === 'approve' ? { paymentVerifiedAt: now } : {}),
        upiReview: review,
        updatedAt: now,
      });
    }
    return { status: 200, body: { ok: true, state, orderFound: !!order } };
  });
}

// ── Guru Portal rules ─────────────────────────────────────────────────────────
// The block below is a verbatim copy of src/lib/guru.ts.
// >>> guru-core
/** Rupees per student, until the shop saves its own amount (siteSettings/guruPortal). */
const GURU_REGISTRATION_FEE = 190;
/** Students in one registration payment or one course purchase. */
const GURU_MAX_STUDENTS = 100;
/** Academy logins are Firebase email accounts made from the user ID; never mailed. */
const GURU_LOGIN_DOMAIN = 'guru.iconoiq.com';
const GURU_LOGIN_RE = /^[A-Z0-9]{4,16}$/;

const cleanGuruLoginId = (raw: unknown): string => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const guruLoginEmail = (loginId: string): string => `${loginId.trim().toLowerCase()}@${GURU_LOGIN_DOMAIN}`;

const guruRound = (n: number) => Math.round(n * 100) / 100;
/** A percentage above 0 and up to 90, else 0. */
const guruPercent = (v: unknown): number => {
  const n = guruRound(Number(v));
  return Number.isFinite(n) && n > 0 && n <= 90 ? n : 0;
};

interface GuruFees {
  fee: number;
  /** 0 = the shop has not switched tax on. */
  taxPercent: number;
}

/** What registration costs: whole rupees 1 to 10,000 per student, and tax only when the shop switched it on. */
const guruFees = (saved: { admissionFee?: unknown; taxOn?: unknown; taxPercent?: unknown } | null | undefined): GuruFees => {
  const n = Math.round(Number(saved?.admissionFee));
  return {
    fee: Number.isFinite(n) && n >= 1 && n <= 10000 ? n : GURU_REGISTRATION_FEE,
    taxPercent: saved?.taxOn === true ? guruPercent(saved.taxPercent) : 0,
  };
};

const guruRegistrationTotal = (count: number, f: GuruFees): { subtotal: number; tax: number; total: number } => {
  const subtotal = Math.max(0, Math.floor(count)) * f.fee;
  const tax = guruRound((subtotal * f.taxPercent) / 100);
  return { subtotal, tax, total: guruRound(subtotal + tax) };
};

const guruText = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A 10-digit Indian mobile number, without +91 / 0 and spaces; '' when it is not one. */
const guruPhone = (v: unknown): string => {
  const d = String(v ?? '').replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : '';
};

const guruEmail = (v: unknown): string => {
  const e = String(v ?? '').trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(e) ? e : '';
};

type GuruErrors<T> = Partial<Record<keyof T, string>>;

interface GuruStudentDetails {
  name: string;
  age: number;
  email: string;
  parentName: string;
  phone: string;
}

/** The enrollment form, cleaned; `errors` says which field to correct. */
const checkGuruStudent = (raw: Record<string, unknown>): { value: GuruStudentDetails; errors: GuruErrors<GuruStudentDetails> } => {
  const age = Number(String(raw.age ?? '').trim() || NaN);
  const value: GuruStudentDetails = {
    name: guruText(raw.name, 60),
    age,
    email: guruEmail(raw.email),
    parentName: guruText(raw.parentName, 60),
    phone: guruPhone(raw.phone),
  };
  const errors: GuruErrors<GuruStudentDetails> = {};
  if (value.name.length < 2) errors.name = "Enter the student's name.";
  if (!Number.isInteger(age) || age < 2 || age > 99) errors.age = 'Enter the age in years (2 to 99).';
  if (!value.email) errors.email = 'Enter a valid email address.';
  if (value.parentName.length < 2) errors.parentName = "Enter the parent's name.";
  if (!value.phone) errors.phone = 'Enter a 10-digit mobile number.';
  return { value, errors };
};

/** Same child in the same academy: enrolling it again would charge the fee twice. */
const guruStudentKey = (s: { name?: unknown; phone?: unknown }): string => [guruText(s.name, 60).toLowerCase(), guruPhone(s.phone)].join('|');

interface GuruAcademyDetails {
  academy: string;
  name: string;
  phone: string;
  city: string;
  partnerCode: string;
  incentiveOn: boolean;
  incentivePercent: number;
  incentiveFor: string;
}

/** The academy as the shop enters it. Whether the partner code exists is checked by the server. */
const checkGuruAcademy = (raw: Record<string, unknown>): { value: GuruAcademyDetails; errors: GuruErrors<GuruAcademyDetails> } => {
  const value: GuruAcademyDetails = {
    academy: guruText(raw.academy, 80),
    name: guruText(raw.name, 60),
    phone: guruPhone(raw.phone),
    city: guruText(raw.city, 60),
    partnerCode: String(raw.partnerCode ?? '').replace(/\s+/g, '').toUpperCase(),
    incentiveOn: raw.incentiveOn === true,
    incentivePercent: guruPercent(raw.incentivePercent),
    incentiveFor: guruText(raw.incentiveFor, 60),
  };
  const errors: GuruErrors<GuruAcademyDetails> = {};
  if (value.academy.length < 2) errors.academy = 'Enter the academy name.';
  if (value.name.length < 2) errors.name = 'Enter the Guru name.';
  if (!value.phone) errors.phone = 'Enter a 10-digit mobile number.';
  if (value.city.length < 2) errors.city = 'Enter the city.';
  if (value.partnerCode && !GURU_LOGIN_RE.test(value.partnerCode)) errors.partnerCode = 'Check the code: 4 to 16 letters and numbers.';
  if (value.incentiveOn && !value.incentivePercent) errors.incentivePercent = 'Enter the incentive, above 0 and up to 90.';
  return { value, errors };
};

interface GuruScheme {
  id: string;
  name: string;
  /** 'free': buy `buy` kits and get `free` more. 'gift': buy at least `buy` kits and get `gift`. */
  kind: 'free' | 'gift';
  buy: number;
  free: number;
  gift: string;
  active: boolean;
}

const guruScheme = (id: string, raw: Record<string, unknown> | null | undefined): GuruScheme | null => {
  const count = (v: unknown) => Math.min(1000, Math.max(0, Math.floor(Number(v) || 0)));
  const s: GuruScheme = {
    id,
    name: guruText(raw?.name, 60),
    kind: raw?.kind === 'gift' ? 'gift' : 'free',
    buy: count(raw?.buy),
    free: raw?.kind === 'gift' ? 0 : count(raw?.free),
    gift: raw?.kind === 'gift' ? guruText(raw?.gift, 80) : '',
    active: raw?.active === true,
  };
  return s.name.length >= 2 && s.buy >= 1 && (s.kind === 'gift' ? s.gift.length >= 2 : s.free >= 1) ? s : null;
};

/** What a scheme gives on top of the kits that are paid for: 4+1 on 10 paid kits gives 2 free. */
const guruSchemeGives = (s: Pick<GuruScheme, 'kind' | 'buy' | 'free' | 'gift'> | null | undefined, paidKits: number): { freeKits: number; gift: string } => {
  if (!s || s.buy < 1 || paidKits < s.buy) return { freeKits: 0, gift: '' };
  return s.kind === 'gift' ? { freeKits: 0, gift: s.gift } : { freeKits: Math.floor(paidKits / s.buy) * s.free, gift: '' };
};

/** The shared margin of a purchase, in percent and rupees. The incentive is part of the Guru's own share. */
const guruSplit = (i: {
  listValue: number;
  discount: number;
  paidValue: number;
  partnerPercent: number;
  incentivePercent: number;
}): { guruPercent: number; guruAmount: number; incentivePercent: number; incentiveAmount: number; partnerPercent: number; partnerAmount: number } => {
  const guruShare = i.listValue > 0 ? guruRound((i.discount * 100) / i.listValue) : 0;
  const incentive = Math.min(guruPercent(i.incentivePercent), guruShare);
  return {
    guruPercent: guruShare,
    guruAmount: guruRound(i.discount),
    incentivePercent: incentive,
    incentiveAmount: guruRound((i.listValue * incentive) / 100),
    partnerPercent: guruPercent(i.partnerPercent),
    partnerAmount: guruRound((i.paidValue * guruPercent(i.partnerPercent)) / 100),
  };
};
// <<< guru-core

type GuruReply = { status: number; body: Record<string, unknown> };
const guruFail = (status: number, error: string, extra: Record<string, unknown> = {}): GuruReply => ({ status, body: { error, ...extra } });
const guruOk = (extra: Record<string, unknown> = {}): GuruReply => ({ status: 200, body: { ok: true, ...extra } });
const guruFix = (errors: Record<string, unknown>) => guruFail(400, 'Please correct the marked fields.', { errors });

const GURU_ID_RE = /^[\w-]{1,128}$/;
/** The ids a teacher ticked: valid document ids, each once. Null when there are none or too many. */
const guruIds = (v: unknown): string[] | null => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(String))];
  return ids.length >= 1 && ids.length <= GURU_MAX_STUDENTS && ids.every((id) => GURU_ID_RE.test(id)) ? ids : null;
};
const guruCourses = (s: Record<string, any>): Record<string, any> => (s.courses && typeof s.courses === 'object' ? s.courses : {});
const guruBillStudent = (id: string, s: Record<string, any>) => ({ id, no: String(s.studentNo || ''), name: String(s.name || '') });
/** The academy as a bill prints it: a later change of the academy never changes an old bill. */
const guruOnBill = (g: Record<string, any>) => ({
  academy: String(g.academy || ''), name: String(g.name || ''), loginId: String(g.loginId || ''), phone: String(g.phone || ''), city: String(g.city || ''),
});
const guruBillNo = (prefix: string, n: number) => `${prefix}-${String(n).padStart(4, '0')}`;

/** How long after choosing the students an order can still be theirs. */
const GURU_PURCHASE_MS = 2 * DAY_MS;

/**
 * Course kits bought in the Guru Portal. The teacher's choice (students,
 * course, scheme) waits in guruPurchases, written by the server; a paid order
 * of the same person with that kit, made after the choice, is matched to it.
 * The students get the course, the bill (guruBills/<order id>) is written, the
 * order says what to pack free, and free kits leave the stock. When the order
 * is cancelled, returned or refunded all of that is taken back; a reopened
 * order gives it again. The payment must be verified, belong to the same
 * person and match the cart it paid for. Exported for tests.
 */
export async function linkGuruKits(
  db: admin.firestore.Firestore,
  orderId: string,
  order: Record<string, any>,
  payment: { uid: string; cartHash?: string; amountPaise?: number; subtotal?: number; partnerUid?: string; partnerCode?: string; partnerSales?: number },
  now: admin.firestore.Timestamp,
): Promise<string[]> {
  const uid = String(order.userId || '');
  if (!uid || payment.uid !== uid) return [];
  const guru = (await db.collection('gurus').doc(uid).get()).data();
  if (!guru) return [];
  const items = Array.isArray(order.items) ? order.items : [];
  if (!payment.cartHash || createHash('sha256').update(cartKey(items)).digest('hex') !== payment.cartHash) return [];

  const quantity = (productId: string) => items.reduce((n: number, it: any) => n + (String(it?.productId || '') === productId ? whole(it?.quantity) : 0), 0);
  let purchaseId = String(order.guruPurchaseId || '');
  if (!purchaseId) {
    const orderedAt = millis(order.createdAt) || now.toMillis();
    const open = (await db.collection('guruPurchases').where('uid', '==', uid).where('status', '==', 'open').get()).docs
      .map((d) => ({ id: d.id, data: d.data() || {} }))
      .filter(({ data }) => quantity(String(data.productId || '')) > 0 && millis(data.createdAt) <= orderedAt && orderedAt - millis(data.createdAt) <= GURU_PURCHASE_MS)
      .sort((a, b) => millis(b.data.createdAt) - millis(a.data.createdAt));
    if (!open.length) return [];
    purchaseId = open[0].id;
  }

  // The partner's percentage, for the shop's own record of who gets what.
  const partner = payment.partnerUid ? (await db.collection('partners').doc(payment.partnerUid).get()).data() : undefined;
  let partnerPercent = guruPercent(partner?.commissionPercent);
  if (partner && !partnerPercent) {
    const s = normalisePartnerMoney((await db.collection('partnerSettings').doc('main').get()).data());
    const sales = (await db.collection('partnerPrivate').doc(String(payment.partnerUid)).get()).data()?.unlockedSales;
    partnerPercent = partnerRate(partnerTierFor(Number(sales) || 0, s, partner.tierOverride), s);
  }

  const orderRef = db.collection('orders').doc(orderId);
  const purchaseRef = db.collection('guruPurchases').doc(purchaseId);
  const billRef = db.collection('guruBills').doc(orderId);
  const countRef = db.collection('guruCounters').doc('bills');
  const studentRef = (id: string) => db.collection('guruStudents').doc(id);

  return db.runTransaction(async (tx) => {
    const [live, purchase, bill, counts] = (await Promise.all([tx.get(orderRef), tx.get(purchaseRef), tx.get(billRef), tx.get(countRef)])).map((s) => s.data());
    if (!live || !purchase || purchase.uid !== uid) return [];
    const ended = ENDED_STATUSES.includes(String(live.status || ''));
    if (bill ? (bill.status === 'cancelled') === ended : ended || purchase.status !== 'open') return [];

    const productId = String(purchase.productId);
    const course = { name: String(purchase.productName || ''), orderId };
    const productRef = db.collection('products').doc(productId);
    const picked: string[] = bill
      ? [...(bill.students || []), ...(bill.freeGiven || [])].map((s: any) => String(s.id))
      : (purchase.studentIds || []).map(String).slice(0, quantity(productId));
    const rows = await Promise.all(picked.map(async (id) => ({ id, data: (await tx.get(studentRef(id))).data() })));
    const product = (await tx.get(productRef)).data();
    const stock = Number(product?.inventory?.stock);
    const moveStock = (by: number) => {
      if (product && by && Number.isFinite(stock)) tx.update(productRef, { inventory: { ...product.inventory, stock: Math.max(0, stock + by) } });
    };

    if (bill && ended) {
      for (const { id, data } of rows) {
        if (!data || guruCourses(data)[productId]?.orderId !== orderId) continue;
        const { [productId]: _gone, ...rest } = guruCourses(data);
        tx.update(studentRef(id), { courses: rest, updatedAt: now });
      }
      tx.update(billRef, { status: 'cancelled', updatedAt: now });
      moveStock(whole(bill.stockTaken));
      return [`guru:${orderId}:cancelled`];
    }

    // A student who left, or got this course another way meanwhile, leaves a kit to give to someone else.
    const placed = rows.filter(({ data }) => data && data.uid === uid && data.status === 'active' && data.stage === 'registered' && !guruCourses(data)[productId]);
    const freeIds = new Set((bill?.freeGiven || []).map((s: any) => String(s.id)));
    for (const { id, data } of placed) {
      tx.update(studentRef(id), { courses: { ...guruCourses(data!), [productId]: { ...course, at: now, ...(freeIds.has(id) ? { free: true } : {}) } }, updatedAt: now });
    }
    const paidKits = bill ? whole(bill.paidKits) : picked.length;
    const gives = bill ? { freeKits: whole(bill.freeKits), gift: String(bill.gift || '') } : guruSchemeGives(purchase.scheme, paidKits);
    const stockTaken = Number.isFinite(stock) ? Math.min(gives.freeKits, Math.max(0, stock)) : 0;
    moveStock(-stockTaken);
    const placedNow = (free: boolean) => placed.filter((r) => freeIds.has(r.id) === free).map((r) => guruBillStudent(r.id, r.data!));

    if (bill) {
      const students = placedNow(false);
      const freeGiven = placedNow(true);
      tx.update(billRef, { status: 'paid', students, freeGiven, kitsToGive: paidKits + gives.freeKits - students.length - freeGiven.length, stockTaken, updatedAt: now });
      return [`guru:${orderId}:paid`];
    }

    const no = whole(counts?.course) + 1;
    const students = placedNow(false);
    const total = money(payment.amountPaise) / 100;
    const subtotal = money(payment.subtotal) || money(live.subtotal);
    const discount = Math.min(subtotal, money(live.couponDiscount) || money(live.discount));
    const delivery = money(live.deliveryCharge);
    const tax = live.gstInclusive ? 0 : money(live.taxAmount);
    const percent = subtotal > 0 ? Math.round((discount * 10000) / subtotal) / 100 : 0;
    const split = guruSplit({
      listValue: subtotal,
      discount,
      paidValue: money(payment.partnerSales),
      partnerPercent,
      incentivePercent: guru.incentiveOn === true ? Number(guru.incentivePercent) : 0,
    });
    const schemeName = gives.freeKits || gives.gift ? String(purchase.scheme?.name || '') : '';
    tx.set(countRef, { course: no }, { merge: true });
    tx.create(billRef, {
      uid, type: 'course', no: guruBillNo('KIT', no), status: 'paid', orderId, orderNo: String(live.orderId || ''), guru: guruOnBill(guru),
      productId, productName: course.name, students, freeGiven: [], paidKits,
      freeKits: gives.freeKits, gift: gives.gift, scheme: schemeName, kitsToGive: paidKits + gives.freeKits - students.length, stockTaken,
      lines: items.map((it: any) => ({ label: guruText(it?.name || course.name, 160), quantity: whole(it?.quantity), rate: money(it?.price), amount: money(it?.price) * whole(it?.quantity) })),
      subtotal, discount, discountPercent: percent, discountCode: discount ? String(payment.partnerCode || live.couponCode || '') : '',
      delivery, tax, taxPercent: tax ? money(live.gstRate) : 0,
      // Points or cashback the academy used at checkout.
      rewards: Math.max(0, Math.round((subtotal - discount + delivery + tax - total) * 100) / 100),
      total, paymentId: String(live.razorpayPaymentId || ''),
      ...(split.incentiveAmount ? { incentive: { percent: split.incentivePercent, amount: split.incentiveAmount, to: String(guru.incentiveFor || '') } } : {}),
      createdAt: now, updatedAt: now,
    });
    tx.update(purchaseRef, { status: 'paid', orderId, paidAt: now, split: { ...split, partnerName: String(partner?.name || '') } });
    tx.update(orderRef, {
      guruPurchaseId: purchaseId,
      guruKit: { academy: String(guru.academy || ''), guru: String(guru.name || ''), loginId: String(guru.loginId || ''), productName: course.name, scheme: schemeName, freeKits: gives.freeKits, gift: gives.gift },
    });
    return [`guru:${orderId}:paid`];
  });
}

/** Marks the students of a paid registration as registered and writes its bill, once. */
async function finishGuruRegistration(db: admin.firestore.Firestore, rzp: string, now: admin.firestore.Timestamp): Promise<void> {
  const draftRef = db.collection('guruAdmissions').doc(rzp);
  const countRef = db.collection('guruCounters').doc('bills');
  await db.runTransaction(async (tx) => {
    const [draft, counts] = (await Promise.all([tx.get(draftRef), tx.get(countRef)])).map((s) => s.data());
    if (!draft || draft.status === 'done') return;
    const refs = (draft.studentIds as string[]).map((id) => db.collection('guruStudents').doc(id));
    const rows = await Promise.all(refs.map(async (ref) => ({ ref, data: (await tx.get(ref)).data() })));
    const no = whole(counts?.registration) + 1;
    // Paid in two windows at once: the shop sees it on the bill and refunds one.
    const twice = rows.filter((r) => r.data?.stage === 'registered').map((r) => String(r.data!.name || ''));
    for (const { ref, data } of rows) {
      if (data && data.stage !== 'registered') tx.update(ref, { stage: 'registered', status: 'active', registeredAt: now, billId: rzp, updatedAt: now });
    }
    const students = (draft.students || []) as Array<Record<string, unknown>>;
    tx.set(countRef, { registration: no }, { merge: true });
    tx.create(db.collection('guruBills').doc(rzp), {
      uid: draft.uid, type: 'registration', no: guruBillNo('REG', no), status: 'paid', guru: draft.guru, students,
      lines: [{ label: 'Student registration fee', quantity: students.length, rate: draft.fee, amount: draft.subtotal }],
      subtotal: draft.subtotal, discount: 0, discountPercent: 0, discountCode: '', delivery: 0,
      tax: draft.tax, taxPercent: draft.taxPercent, total: draft.total, paymentId: rzp,
      ...(twice.length ? { paidTwice: twice } : {}),
      createdAt: now, updatedAt: now,
    });
    tx.update(draftRef, { status: 'done', doneAt: now });
  });
}

/** Asks Razorpay about one started registration and finishes it when it is paid in full. */
async function settleGuruDraft(
  db: admin.firestore.Firestore,
  rzp: string,
  draft: Record<string, any>,
  now: admin.firestore.Timestamp,
): Promise<'paid' | 'waiting' | 'unpaid'> {
  if (draft.status === 'done') return 'paid';
  const { state, order } = await paymentState(rzp);
  if (state !== 'paid') return state;
  if (Number(order.amount) !== whole(draft.amountPaise)) throw new Error(`registration ${rzp}: amount differs`);
  await finishGuruRegistration(db, rzp, now);
  return 'paid';
}

/** A registration nobody paid is no longer asked about after this. */
const GURU_DRAFT_MS = 3 * DAY_MS;

type GuruAuth = Pick<admin.auth.Auth, 'createUser' | 'updateUser' | 'deleteUser'>;

/** The academy form, and that its partner code works and leaves room for the incentive. */
async function guruAcademyInput(db: admin.firestore.Firestore, input: Record<string, unknown>) {
  const { value, errors } = checkGuruAcademy(input);
  if (value.partnerCode && !errors.partnerCode) {
    const link = (await db.collection('partnerCodes').doc(value.partnerCode).get()).data();
    if (!link?.uid || link.active === false) errors.partnerCode = 'No active partner has this code.';
    else {
      const own = guruPercent(link.customerPercent) || normalisePartnerMoney((await db.collection('partnerSettings').doc('main').get()).data()).customerDiscountPercent;
      if (value.incentiveOn && value.incentivePercent > own) errors.incentivePercent = `The incentive comes out of the Guru's ${own}%, so it cannot be more.`;
    }
  } else if (value.incentiveOn && !value.partnerCode) errors.partnerCode = 'Choose the partner code first: the incentive is part of its discount.';
  return { value, errors };
}

/** Admins: academies and their logins. */
async function guruAcademyAdmin(
  db: admin.firestore.Firestore,
  auth: GuruAuth,
  adminUid: string,
  body: Record<string, any>,
  input: Record<string, unknown>,
  now: admin.firestore.Timestamp,
): Promise<GuruReply> {
  const password = String(body.password || '');
  const badPassword = password.length < 8 || password.length > 64 ? 'Password: 8 to 64 characters.' : '';

  if (body.op === 'academy-create') {
    const { value, errors } = await guruAcademyInput(db, input);
    const loginId = cleanGuruLoginId(input.loginId);
    const all: Record<string, unknown> = { ...errors };
    if (!GURU_LOGIN_RE.test(loginId)) all.loginId = 'User ID: 4 to 16 letters and numbers.';
    if (badPassword) all.password = badPassword;
    if (Object.keys(all).length) return guruFix(all);
    const email = guruLoginEmail(loginId);
    let uid: string;
    try {
      uid = (await auth.createUser({ email, password, displayName: value.name })).uid;
    } catch (err: any) {
      if (err?.code === 'auth/email-already-exists') return guruFix({ loginId: 'Another academy has this user ID.' });
      throw err;
    }
    await db.runTransaction(async (tx) => {
      tx.set(db.collection('users').doc(uid), { uid, email, username: value.name, role: 'user', phone: value.phone, createdAt: now, updatedAt: now }, { merge: true });
      tx.set(db.collection('gurus').doc(uid), { uid, loginId, ...value, status: 'active', studentSeq: 0, createdBy: adminUid, createdAt: now, updatedAt: now });
    });
    return guruOk({ uid, loginId });
  }

  const uid = String(body.uid || '');
  if (!GURU_ID_RE.test(uid)) return guruFail(400, 'invalid uid');
  const ref = db.collection('gurus').doc(uid);
  const guru = (await ref.get()).data();
  // No loginId = a teacher record of the first portal (29 Dec 2026), which hangs on a normal shop or admin account:
  // never an academy, so its account can never get a new password or be deleted from here.
  if (!guru?.loginId || guru.status === 'deleted') return guruFail(404, 'Academy not found.');

  if (body.op === 'academy-edit') {
    const { value, errors } = await guruAcademyInput(db, input);
    if (Object.keys(errors).length) return guruFix(errors);
    await ref.update({ ...value, updatedAt: now });
    return guruOk();
  }
  if (body.op === 'academy-password') {
    if (badPassword) return guruFix({ password: badPassword });
    await auth.updateUser(uid, { password });
    return guruOk();
  }
  if (body.op === 'academy-status') {
    if (body.status !== 'active' && body.status !== 'inactive') return guruFail(400, 'status must be active|inactive');
    await ref.update({ status: body.status, updatedAt: now });
    return guruOk();
  }
  // academy-delete: the login goes, the academy and its students leave every list; bills and orders stay for the accounts.
  try {
    await auth.deleteUser(uid);
  } catch (err: any) {
    if (err?.code !== 'auth/user-not-found') throw err;
  }
  await ref.update({ status: 'deleted', deletedAt: now, deletedBy: adminUid, updatedAt: now });
  const mine = await db.collection('guruStudents').where('uid', '==', uid).get();
  await Promise.all(mine.docs.filter((d) => d.data()?.status === 'active').map((d) => d.ref.update({ status: 'removed', removedAt: now, removedBy: adminUid, updatedAt: now })));
  return guruOk();
}

/**
 * The Guru Portal (/guru), body.op:
 *   academy-create|edit|password|status|delete   admins: academies and their logins
 *   enroll    add a student (free)
 *   edit      correct a student (the academy's own, or any for an admin)
 *   remove    the academy: a student not registered yet; admins: any without a paid course
 *   register  start one payment for the ticked students. They wait in
 *             guruAdmissions/<razorpay order id>, readable by nobody
 *   confirm   after the payment: Razorpay is asked, then the students are
 *             registered and the bill is written. The only way to be registered
 *   course    keep the chosen students, course and scheme for the checkout that follows
 *   give      put more registered students on free kits of a paid purchase
 *   sync      on opening the portal: finish payments whose window was closed
 *             too early, and link paid kit orders that were missed
 * The registration's Razorpay order carries no rw_uid note, so it can never
 * become a payments/ record or mark a shop order paid. Exported for tests.
 */
export async function guruPortal(
  db: admin.firestore.Firestore,
  auth: GuruAuth,
  uid: string,
  isAdmin: boolean,
  body: Record<string, any>,
  now: admin.firestore.Timestamp,
): Promise<GuruReply> {
  const input = (body.input && typeof body.input === 'object' ? body.input : {}) as Record<string, unknown>;
  const id = String(body.id || '');
  const guruRef = db.collection('gurus').doc(uid);
  const students = db.collection('guruStudents');
  const drafts = db.collection('guruAdmissions');

  if (['academy-create', 'academy-edit', 'academy-password', 'academy-status', 'academy-delete'].includes(body.op)) {
    if (!isAdmin) return guruFail(403, 'admins only');
    return guruAcademyAdmin(db, auth, uid, body, input, now);
  }
  if (!['enroll', 'edit', 'remove', 'register', 'confirm', 'course', 'give', 'sync'].includes(body.op)) return guruFail(400, 'unknown op');

  const guru = (await guruRef.get()).data();
  const adminEdit = isAdmin && (body.op === 'edit' || body.op === 'remove');
  if (!adminEdit) {
    if (!guru?.loginId || guru.status === 'deleted') return guruFail(403, 'This account has no academy login.');
    // Money already paid is still finished for an academy that was switched off.
    if (guru.status !== 'active' && body.op !== 'confirm' && body.op !== 'sync') return guruFail(403, 'Your academy login is switched off. Please contact ICONOIQ.');
  }

  if (body.op === 'enroll') {
    const { value, errors } = checkGuruStudent(input);
    if (Object.keys(errors).length) return guruFix(errors);
    const key = guruStudentKey(value);
    return db.runTransaction(async (tx) => {
      const [g, mine] = await Promise.all([tx.get(guruRef), tx.get(students.where('uid', '==', uid))]);
      if (mine.docs.some((d) => d.data()?.status === 'active' && guruStudentKey(d.data() || {}) === key)) return guruFail(409, 'This student is already enrolled.');
      const seq = whole(g.data()?.studentSeq) + 1;
      const studentNo = `${g.data()?.loginId}-${String(seq).padStart(3, '0')}`;
      const newId = `${uid}_${seq}`;
      tx.update(guruRef, { studentSeq: seq });
      tx.create(students.doc(newId), { ...value, uid, studentNo, stage: 'enrolled', status: 'active', courses: {}, createdAt: now, updatedAt: now });
      return guruOk({ id: newId, studentNo });
    });
  }

  if (body.op === 'edit' || body.op === 'remove') {
    if (!GURU_ID_RE.test(id)) return guruFail(400, 'invalid id');
    const { value, errors } = checkGuruStudent(input);
    if (body.op === 'edit' && Object.keys(errors).length) return guruFix(errors);
    return db.runTransaction(async (tx) => {
      const s = (await tx.get(students.doc(id))).data();
      if (!s || s.status !== 'active' || (s.uid !== uid && !isAdmin)) return guruFail(404, 'Student not found.');
      if (body.op === 'edit') {
        tx.update(students.doc(id), { ...value, updatedAt: now });
        return guruOk();
      }
      if (Object.keys(guruCourses(s)).length) return guruFail(409, 'This student has a paid course. Cancel or refund that order first.');
      if (s.stage === 'registered' && !isAdmin) return guruFail(409, 'The registration of this student is paid. Please contact ICONOIQ to remove the student.');
      tx.update(students.doc(id), { status: 'removed', removedAt: now, removedBy: uid, updatedAt: now });
      return guruOk();
    });
  }

  /** The ticked students, all of this academy and in the right stage; else what is wrong. */
  const chosen = async (stage: 'enrolled' | 'registered'): Promise<Array<{ id: string; data: Record<string, any> }> | GuruReply> => {
    const ids = guruIds(body.ids);
    if (!ids) return guruFail(400, `Choose 1 to ${GURU_MAX_STUDENTS} students.`);
    const rows = await Promise.all(ids.map(async (sid) => ({ id: sid, data: (await students.doc(sid).get()).data() || {} })));
    if (rows.some((r) => r.data.uid !== uid || r.data.status !== 'active')) return guruFail(404, 'A chosen student is no longer in your list. Please choose again.');
    if (rows.some((r) => r.data.stage !== stage)) {
      return guruFail(409, stage === 'enrolled' ? 'A chosen student is already registered. Please choose again.' : 'Only registered students can get a course.');
    }
    return rows;
  };

  if (body.op === 'register') {
    const rows = await chosen('enrolled');
    if (!Array.isArray(rows)) return rows;
    const ids = rows.map((r) => r.id).sort();
    const fees = guruFees((await db.collection('siteSettings').doc('guruPortal').get()).data());
    const sums = guruRegistrationTotal(ids.length, fees);
    const amountPaise = Math.round(sums.total * 100);
    const reply = (rzp: string) => guruOk({ razorpayOrderId: rzp, amount: amountPaise, keyId: process.env.RAZORPAY_KEY_ID });
    // One of these students is in a payment started before: never charge twice.
    for (const d of (await drafts.where('uid', '==', uid).where('status', '==', 'open').get()).docs) {
      const draft = d.data() || {};
      const before = (draft.studentIds || []) as string[];
      if (!before.some((s) => ids.includes(s))) continue;
      const state = await settleGuruDraft(db, d.id, draft, now);
      const same = before.length === ids.length && [...before].sort().every((s, i) => s === ids[i]);
      if (state === 'paid') return same ? guruOk({ registered: true, billId: d.id }) : guruFail(409, 'Some of these students were just registered by an earlier payment. Please choose again.');
      if (state === 'waiting') return guruFail(409, 'A payment for one of these students is still being confirmed. Please wait a few minutes.');
      if (same && whole(draft.amountPaise) === amountPaise) return reply(d.id);
    }
    const order = await razorpayCreateOrder(amountPaise, `guru_${now.toMillis()}`, { type: 'guru_registration', academy: guruText(guru!.academy, 80), students: String(ids.length) });
    await drafts.doc(order.id).set({
      uid, studentIds: ids, students: rows.map((r) => guruBillStudent(r.id, r.data)), guru: guruOnBill(guru!),
      fee: fees.fee, taxPercent: fees.taxPercent, ...sums, amountPaise, status: 'open', createdAt: now, updatedAt: now,
    });
    return reply(order.id);
  }

  if (body.op === 'confirm') {
    if (!GURU_ID_RE.test(id)) return guruFail(400, 'invalid id');
    const draft = (await drafts.doc(id).get()).data();
    if (!draft || draft.uid !== uid) return guruFail(404, 'Payment not found.');
    return guruOk({ state: await settleGuruDraft(db, id, draft, now) });
  }

  if (body.op === 'course') {
    const productId = String(body.productId || '');
    const schemeId = String(body.schemeId || '');
    if (!GURU_ID_RE.test(productId) || (schemeId && !GURU_ID_RE.test(schemeId))) return guruFail(400, 'Choose the course.');
    const rows = await chosen('registered');
    if (!Array.isArray(rows)) return rows;
    const [product, schemeDoc] = await Promise.all([
      db.collection('products').doc(productId).get(),
      schemeId ? db.collection('guruSchemes').doc(schemeId).get() : null,
    ]);
    const p = product.data();
    if (!p || p.flags?.isActive !== true) return guruFail(409, 'This course is not available now.');
    if (rows.some((r) => guruCourses(r.data)[productId])) return guruFail(409, 'A chosen student already has this course. Please choose again.');
    const scheme = schemeDoc ? guruScheme(schemeId, schemeDoc.data()) : null;
    if (schemeId && !scheme?.active) return guruFail(409, 'This scheme is no longer running. Please choose again.');
    if (scheme && rows.length < scheme.buy) return guruFail(409, `${scheme.name} needs at least ${scheme.buy} students.`);
    const need = rows.length + guruSchemeGives(scheme, rows.length).freeKits;
    if (whole(p.inventory?.stock) < need) return guruFail(409, `Only ${whole(p.inventory?.stock)} kits of this course are in stock; this purchase needs ${need}.`);
    const purchaseId = `${uid}_${now.toMillis()}`;
    await db.collection('guruPurchases').doc(purchaseId).set({
      uid, productId, productName: guruText(p.name || 'Course kit', 160), studentIds: rows.map((r) => r.id), scheme, status: 'open', createdAt: now,
    });
    return guruOk({ id: purchaseId });
  }

  if (body.op === 'give') {
    const ids = guruIds(body.ids);
    if (!GURU_ID_RE.test(id) || !ids) return guruFail(400, 'Choose the students.');
    const billRef = db.collection('guruBills').doc(id);
    return db.runTransaction(async (tx) => {
      const bill = (await tx.get(billRef)).data();
      if (!bill || bill.uid !== uid || bill.type !== 'course' || bill.status !== 'paid') return guruFail(404, 'Purchase not found.');
      if (ids.length > whole(bill.kitsToGive)) return guruFail(409, `You can give ${whole(bill.kitsToGive)} more.`);
      const rows = await Promise.all(ids.map(async (sid) => ({ id: sid, data: (await tx.get(students.doc(sid))).data() || {} })));
      if (rows.some((r) => r.data.uid !== uid || r.data.status !== 'active' || r.data.stage !== 'registered' || guruCourses(r.data)[bill.productId])) {
        return guruFail(409, 'A chosen student cannot get this course. Please choose again.');
      }
      for (const r of rows) {
        tx.update(students.doc(r.id), { courses: { ...guruCourses(r.data), [bill.productId]: { name: bill.productName, orderId: id, at: now, free: true } }, updatedAt: now });
      }
      tx.update(billRef, { freeGiven: [...(bill.freeGiven || []), ...rows.map((r) => guruBillStudent(r.id, r.data))], kitsToGive: whole(bill.kitsToGive) - ids.length, updatedAt: now });
      return guruOk();
    });
  }

  // sync
  const [open, choices] = await Promise.all([
    drafts.where('uid', '==', uid).where('status', '==', 'open').get(),
    db.collection('guruPurchases').where('uid', '==', uid).where('status', '==', 'open').get(),
  ]);
  let registered = 0;
  let waiting = 0;
  const recent = open.docs.map((d) => ({ id: d.id, data: d.data() || {} })).sort((a, b) => millis(b.data.createdAt) - millis(a.data.createdAt)).slice(0, 10);
  await Promise.all(recent.map(async ({ id: rzp, data }) => {
    try {
      const state = await settleGuruDraft(db, rzp, data, now);
      if (state === 'paid') registered++;
      else if (state === 'waiting') waiting++;
      else if (now.toMillis() - millis(data.createdAt) > GURU_DRAFT_MS) await drafts.doc(rzp).update({ status: 'expired' });
    } catch (err) {
      console.warn('[notify-order] guru registration', rzp, 'not checked:', err instanceof Error ? err.message : err);
    }
  }));
  let linked = 0;
  if (choices.docs.length) {
    const oldest = Math.min(...choices.docs.map((d) => millis(d.data()?.createdAt)));
    const orders = await db.collection('orders').where('userId', '==', uid).get();
    for (const d of orders.docs) {
      const order = d.data() || {};
      if (order.guruPurchaseId || order.razorpayOrderId !== d.id) continue;
      if (ENDED_STATUSES.includes(String(order.status || '')) || millis(order.createdAt) < oldest) continue;
      try {
        const payment = await loadPayment(db, d.id);
        if (payment) linked += (await linkGuruKits(db, d.id, order, payment, now)).length;
      } catch (err) {
        console.warn('[notify-order] guru kit order', d.id, 'not checked:', err instanceof Error ? err.message : err);
      }
    }
    // A choice that was never paid stops being asked about.
    await Promise.all(choices.docs.filter((d) => now.toMillis() - millis(d.data()?.createdAt) > GURU_DRAFT_MS).map(async (d) => {
      const live = (await d.ref.get()).data();
      if (live?.status === 'open') await d.ref.update({ status: 'expired' });
    }));
  }
  return guruOk({ registered, waiting, linked });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const idToken = getBearerToken(req);
  if (!idToken) return res.status(401).json({ error: 'Missing Authorization bearer token' });

  const body = (req.body || {}) as {
    /**
     * 'reconcile-rewards': sync this order's payment and points/cashback instead of sending a push.
     * 'release-holds': free points/cashback reserved by unpaid checkouts (no orderId needed).
     * 'scratch-card': scratch the caller's card for orderId; the server draws the prize.
     * 'coin-reveal': the caller scratched the Lakshmi coin card of their order orderId.
     */
    action?: string;
    orderId?: string;
    /** release-holds: only this checkout's hold (the customer closed the payment window). */
    razorpayOrderId?: string;
    /** release-holds and refresh-partner, admins only: whose holds or figures (default: the caller's). review-partner-earning: the partner. */
    uid?: string;
    /** review-partner-earning (admins only): 'pay' clears the check, 'own' = the partner's own order. */
    decision?: string;
    /** upi-claim: the UPI transaction reference and the uploaded screenshot URL. review-upi-payment: decision approve|reject, reason. */
    utr?: string;
    screenshotUrl?: string;
    reason?: string;
    audience?: 'customer' | 'admins' | 'delivery';
    title?: string;
    body?: string;
    url?: string;
    data?: Record<string, string>;
  };

  const orderId = String(body.orderId || '').trim();
  const audience = body.audience;
  const title = String(body.title || '').trim();
  const message = String(body.body || '').trim();

  const isReconcile = body.action === 'reconcile-rewards';
  const isRelease = body.action === 'release-holds';
  const isScratch = body.action === 'scratch-card';
  const isPartnerRefresh = body.action === 'refresh-partner';
  const isCoinReveal = body.action === 'coin-reveal';
  const isPartnerReview = body.action === 'review-partner-earning';
  const isUpiClaim = body.action === 'upi-claim';
  const isUpiReview = body.action === 'review-upi-payment';
  const isPlayWin = body.action === 'play-win';
  const isGiftClaim = body.action === 'play-gift-claim';
  const isGiftReview = body.action === 'play-gift-review';
  const isPartnerAccount = body.action === 'partner-account';
  const isGuru = body.action === 'guru';
  if (!orderId && !isRelease && !isPartnerRefresh && !isPartnerReview && !isPartnerAccount && !isGuru) return res.status(400).json({ error: 'orderId is required' });
  // An order id (and a card id, a document id under the caller's own user
  // document) is one path segment: a slash would reach another document.
  if (orderId && !/^[\w-]{1,128}$/.test(orderId)) return res.status(400).json({ error: 'invalid orderId' });
  if (!isReconcile && !isRelease && !isScratch && !isPartnerRefresh && !isCoinReveal && !isPartnerReview && !isUpiClaim && !isUpiReview && !isPlayWin && !isGiftClaim && !isGiftReview && !isPartnerAccount && !isGuru) {
    if (!audience || !['customer', 'admins', 'delivery'].includes(audience)) {
      return res.status(400).json({ error: 'audience must be customer|admins|delivery' });
    }
    if (!title || !message) return res.status(400).json({ error: 'title and body are required' });
  }

  let app;
  try {
    app = initAdmin();
  } catch (err: any) {
    return res.status(500).json({ error: 'Admin SDK init failed', detail: err.message });
  }

  const auth = admin.auth(app);
  const db = admin.firestore(app);

  let callerUid: string;
  try {
    const decoded = await auth.verifyIdToken(idToken);
    callerUid = decoded.uid;
  } catch {
    return res.status(401).json({ error: 'Invalid ID token' });
  }

  const callerProfileSnap = await db.collection('users').doc(callerUid).get();
  const isAdmin = callerProfileSnap.data()?.role === 'admin';

  if (isRelease) {
    const uid = isAdmin && body.uid ? String(body.uid) : callerUid;
    const rzp = body.razorpayOrderId ? String(body.razorpayOrderId) : undefined;
    // An admin-supplied uid and the order id end up in document paths
    // (users/<uid>/..., payments/<rzp>): one path segment each. The caller's
    // own uid comes from the verified token.
    const segment = /^[\w-]{1,128}$/;
    if ((isAdmin && body.uid && !segment.test(uid)) || (rzp !== undefined && !segment.test(rzp))) {
      return res.status(400).json({ error: 'invalid uid or razorpayOrderId' });
    }
    try {
      return res.status(200).json({ ok: true, ...(await releaseHolds(db, uid, rzp)) });
    } catch (err: any) {
      // Holds stay in place until Razorpay can confirm the payment never happened.
      return res.status(503).json({ error: 'Could not check the payment with Razorpay', detail: err?.message || String(err) });
    }
  }

  if (isPartnerRefresh) {
    // Re-derive a partner's unlocks once a return window has ended (the
    // partner area calls this when viewsDueAt has passed; the admin before a
    // claim is fulfilled). Only the caller's own figures, or any for an admin.
    const uid = isAdmin && body.uid ? String(body.uid) : callerUid;
    if (!/^[\w-]{1,128}$/.test(uid)) return res.status(400).json({ error: 'invalid uid' });
    try {
      // A partner's own call costs one read until an order actually leaves its
      // window (viewsDueAt null = none pending; missing = never refreshed), so
      // repeated calls cannot burn the daily Firestore read quota.
      if (!isAdmin) {
        const p = (await db.collection('partners').doc(uid).get()).data();
        if (!p) return res.status(200).json({ ok: true, changed: false });
        const due = p.viewsDueAt === undefined ? 0 : p.viewsDueAt === null ? null : millis(p.viewsDueAt);
        if (due === null || due > Date.now()) return res.status(200).json({ ok: true, changed: false });
      }
      return res.status(200).json({ ok: true, changed: await refreshPartnerTotals(db, uid, admin.firestore.Timestamp.now()) });
    } catch (err) {
      console.error('[notify-order] refresh-partner failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'refresh_failed' });
    }
  }

  if (isPartnerAccount) {
    if (!isAdmin) return res.status(403).json({ error: 'admins only' });
    try {
      const r = await partnerAccount(auth, db, body, callerUid, admin.firestore.Timestamp.now());
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error('[notify-order] partner-account failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'Could not save the partner. Try again.' });
    }
  }

  if (isGuru) {
    try {
      const r = await guruPortal(db, auth, callerUid, isAdmin, body, admin.firestore.Timestamp.now());
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error('[notify-order] guru failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'Could not reach the payment service. Please try again.' });
    }
  }

  if (isPartnerReview) {
    // The admin decides a commission held for a self-referral check.
    if (!isAdmin) return res.status(403).json({ error: 'admins only' });
    const uid = String(body.uid || '');
    const rzp = String(body.razorpayOrderId || '');
    const decision = body.decision;
    if (!/^[\w-]{1,128}$/.test(uid) || !/^[\w-]{1,128}$/.test(rzp) || (decision !== 'pay' && decision !== 'own')) {
      return res.status(400).json({ error: 'uid, razorpayOrderId and decision (pay|own) are required' });
    }
    try {
      return res.status(200).json({ ok: true, changed: await reviewPartnerEarning(db, uid, rzp, decision, callerUid, admin.firestore.Timestamp.now()) });
    } catch (err) {
      console.error('[notify-order] review-partner-earning failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'review_failed' });
    }
  }

  if (isUpiClaim || isUpiReview) {
    if (!orderId.startsWith('upi_')) return res.status(400).json({ error: 'not a UPI payment' });
    if (isUpiReview && !isAdmin) return res.status(403).json({ error: 'admins only' });
    if (isUpiReview && body.decision !== 'approve' && body.decision !== 'reject') {
      return res.status(400).json({ error: 'decision must be approve|reject' });
    }
    try {
      const r = isUpiClaim
        ? await claimUpiPayment(db, callerUid, orderId, body.utr, body.screenshotUrl)
        : await reviewUpiPayment(db, callerUid, orderId, body.decision as 'approve' | 'reject', body.reason);
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error(`[notify-order] ${body.action} failed:`, err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'upi_failed' });
    }
  }

  if (isScratch) {
    try {
      // Always the caller's own card: users/<callerUid>/scratchCards/<orderId>.
      const r = await scratchCard(db, callerUid, orderId);
      return res.status(r.status).json(r.body);
    } catch (err) {
      // Nothing was written: the card stays unscratched for another try.
      console.error('[notify-order] scratch-card failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'scratch_failed' });
    }
  }

  if (isPlayWin) {
    try {
      // Always the caller's own order and payment (checked inside), or one of the caller's free games today.
      const r = await playWinChance(db, callerUid, orderId, (body as { game?: unknown }).game, undefined, (body as { nonce?: unknown }).nonce);
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error('[notify-order] play-win failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'play_failed' });
    }
  }

  if (isGiftClaim || isGiftReview) {
    if (isGiftReview && !isAdmin) return res.status(403).json({ error: 'admins only' });
    try {
      // orderId carries the play id (claim, always the caller's own) or the claim id (review).
      const r = isGiftClaim
        ? await claimPlayGift(db, callerUid, orderId, (body as { address?: unknown }).address)
        : await reviewPlayGift(db, callerUid, orderId, body.decision, (body as { note?: unknown }).note);
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error(`[notify-order] ${body.action} failed:`, err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'gift_failed' });
    }
  }

  if (isCoinReveal) {
    try {
      // Always the caller's own order (orders/<orderId>.userId and the payment's uid).
      const r = await revealCoinGift(db, callerUid, orderId);
      return res.status(r.status).json(r.body);
    } catch (err) {
      console.error('[notify-order] coin-reveal failed:', err instanceof Error ? err.message : err);
      return res.status(503).json({ error: 'reveal_failed' });
    }
  }

  const orderSnap = await db.collection('orders').doc(orderId).get();
  if (!orderSnap.exists) return res.status(404).json({ error: 'Order not found' });
  const order = orderSnap.data() as Record<string, any>;

  // Authorise the caller against this order.
  const isOwner = order.userId === callerUid;
  const isAssignedDelivery =
    order.delivery_partner_id === callerUid || order.delivery_boy_id === callerUid;

  if (!isAdmin && !isOwner && !isAssignedDelivery) {
    return res.status(403).json({ error: 'Not authorised for this order' });
  }

  if (isReconcile) {
    try {
      const result = await reconcileRewards(db, orderId, order);
      return res.status(200).json({ ok: true, ...result });
    } catch (err: any) {
      // Usually Razorpay could not be asked whether the order was paid; nothing was guessed.
      return res.status(503).json({ error: 'Could not check this payment right now', detail: err?.message || String(err) });
    }
  }

  // Resolve recipient tokens.
  let tokens: string[] = [];
  let recipientLabel = '';
  if (audience === 'customer') {
    if (!order.userId) {
      return res.status(200).json({ ok: true, notified: false, reason: 'no_customer_uid' });
    }
    tokens = await tokensForUid(db, order.userId);
    recipientLabel = `customer:${order.userId}`;
  } else if (audience === 'admins') {
    tokens = await tokensForRole(db, 'admin');
    recipientLabel = 'admins';
  } else {
    const partnerUid = order.delivery_partner_id || order.delivery_boy_id;
    if (!partnerUid) {
      return res.status(200).json({ ok: true, notified: false, reason: 'no_delivery_assigned' });
    }
    tokens = await tokensForUid(db, partnerUid);
    recipientLabel = `delivery:${partnerUid}`;
  }

  if (!tokens.length) {
    return res.status(200).json({ ok: true, notified: false, reason: 'no_tokens', recipient: recipientLabel });
  }

  const dataPayload: Record<string, string> = {
    orderId,
    audience,
    title,
    body: message,
    tag: `order-${orderId}`,
    ...(body.url ? { url: body.url } : {}),
    ...(body.data || {}),
  };

  try {
    const messaging = admin.messaging(app);
    const resp = await messaging.sendEachForMulticast({
      tokens,
      data: dataPayload,
      webpush: {
        fcmOptions: body.url ? { link: body.url } : undefined,
      },
    });

    // Best-effort cleanup of dead tokens.
    const invalid: string[] = [];
    resp.responses.forEach((r, idx) => {
      if (!r.success) {
        const code = r.error?.code || '';
        if (
          code.includes('registration-token-not-registered') ||
          code.includes('invalid-argument') ||
          code.includes('invalid-registration-token')
        ) {
          invalid.push(tokens[idx]);
        }
      }
    });
    if (invalid.length) {
      await Promise.allSettled(invalid.map((t) => db.collection('userTokens').doc(t).delete()));
    }

    return res.status(200).json({
      ok: true,
      notified: true,
      recipient: recipientLabel,
      successCount: resp.successCount,
      failureCount: resp.failureCount,
      cleanedTokens: invalid.length,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Send failed', detail: err.message });
  }
}
