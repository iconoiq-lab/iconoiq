import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLAY_SETTINGS,
  checkGiftAddress,
  drawPlayPrize,
  drawSlotProduct,
  freePlayIds,
  normalisePlaySettings,
  playChanceOpen,
  playDayKey,
  playPrizeLabel,
  playPrizeTerms,
  playTotalWeight,
  wheelSegments,
  wheelStopIndex,
} from '../src/lib/playWin.ts';

test('defaults: 2 free games a day, a points prize first, and a no-win share', () => {
  const s = normalisePlaySettings(null);
  assert.equal(s.freePerDay, 2);
  assert.equal(s.prizes[0].type, 'points');
  assert.ok(s.noWinWeight > 0);
  assert.deepEqual(normalisePlaySettings(DEFAULT_PLAY_SETTINGS), s);
});

test('normalise: freePerDay is a whole number from 0 to 10', () => {
  assert.equal(normalisePlaySettings({ freePerDay: 3.7 }).freePerDay, 3);
  assert.equal(normalisePlaySettings({ freePerDay: -4 }).freePerDay, 0);
  assert.equal(normalisePlaySettings({ freePerDay: 99 }).freePerDay, 10);
  assert.equal(normalisePlaySettings({ freePerDay: 'x' as unknown as number }).freePerDay, 2);
});

test('normalise: a points prize keeps its value and never needs a minimum order', () => {
  const s = normalisePlaySettings({
    prizes: [{ label: '', type: 'points', value: 25, minOrder: 999, maxDiscount: 0, validDays: 30, weight: 5 }],
  });
  assert.equal(s.prizes[0].type, 'points');
  assert.equal(s.prizes[0].value, 25);
  assert.equal(s.prizes[0].minOrder, 0);
});

test('labels and terms for every prize type', () => {
  const base = { label: '', minOrder: 0, maxDiscount: 0, validDays: 30, weight: 1 };
  assert.equal(playPrizeLabel({ ...base, type: 'points', value: 10 }), '10 POINTS');
  assert.equal(playPrizeLabel({ ...base, type: 'percent', value: 5 }), '5% OFF');
  assert.equal(playPrizeLabel({ ...base, type: 'flat', value: 100 }), '₹100 OFF');
  assert.equal(playPrizeLabel({ ...base, type: 'flat', value: 100, label: '₹100 GIFT' }), '₹100 GIFT');
  assert.match(playPrizeTerms({ ...base, type: 'points', value: 10 }), /Rewards wallet/);
});

test('draw: weights map rolls to prizes, out-of-range rolls lose', () => {
  const s = normalisePlaySettings({
    noWinWeight: 2,
    prizes: [
      { label: '', type: 'points', value: 10, minOrder: 0, maxDiscount: 0, validDays: 30, weight: 3 },
      { label: '', type: 'percent', value: 5, minOrder: 0, maxDiscount: 50, validDays: 30, weight: 1 },
    ],
  });
  assert.equal(playTotalWeight(s), 6);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((r) => drawPlayPrize(s, r)), [0, 0, 0, 1, -1, -1]);
  assert.equal(drawPlayPrize(s, 6), -1);
  assert.equal(drawPlayPrize(s, -1), -1);
  assert.equal(drawPlayPrize(s, Number.NaN), -1);
});

test('playDayKey rolls over at midnight India time, not UTC', () => {
  // 2026-12-04 18:29 UTC = 23:59 IST on the 4th; 18:30 UTC = 00:00 IST on the 5th.
  assert.equal(playDayKey(Date.UTC(2026, 11, 4, 18, 29)), '20261204');
  assert.equal(playDayKey(Date.UTC(2026, 11, 4, 18, 30)), '20261205');
  assert.equal(playDayKey(Date.UTC(2026, 11, 31, 20, 0)), '20270101');
});

test('freePlayIds: one id per free game, safe for Firestore doc ids', () => {
  assert.deepEqual(freePlayIds('20261204', 2), ['free-20261204-1', 'free-20261204-2']);
  assert.deepEqual(freePlayIds('20261204', 0), []);
  assert.deepEqual(freePlayIds('20261204', -3), []);
  for (const id of freePlayIds('20261204', 10)) assert.match(id, /^[\w-]{1,128}$/);
});

test('order chances: paid, big enough, not cancelled, within the play window', () => {
  const s = normalisePlaySettings({ enabled: true, minOrder: 500, playDays: 7 });
  const base = { s, status: 'confirmed', paid: true, dealer: false, amountRupees: 600, orderedAtMs: 1_000_000, enabledAtMs: 1, nowMs: 1_000_000 };
  assert.equal(playChanceOpen(base), true);
  assert.equal(playChanceOpen({ ...base, paid: false }), false);
  assert.equal(playChanceOpen({ ...base, dealer: true }), false);
  assert.equal(playChanceOpen({ ...base, amountRupees: 499 }), false);
  assert.equal(playChanceOpen({ ...base, status: 'cancelled' }), false);
  assert.equal(playChanceOpen({ ...base, nowMs: 1_000_000 + 8 * 86_400_000 }), false);
});

test('wheel: at least 6 slices, every prize with a chance shows, stop index lands on it', () => {
  const s = normalisePlaySettings(null);
  const segs = wheelSegments(s);
  assert.ok(segs.length >= 6);
  s.prizes.forEach((p, i) => {
    if (p.weight > 0) assert.ok(segs.some((x) => x.prizeIndex === i), `prize ${i} missing`);
  });
  assert.ok(segs.some((x) => x.prizeIndex === -1));
  for (const want of [-1, 0, 1]) assert.equal(segs[wheelStopIndex(segs, want, 3)].prizeIndex, want);
});

test('gift prize: value 1, no minimum order, label FREE GIFT unless named', () => {
  const s = normalisePlaySettings({
    prizes: [{ label: 'SILVER COIN', type: 'gift', value: 9, minOrder: 999, maxDiscount: 50, validDays: 15, weight: 1 }],
  });
  assert.equal(s.prizes[0].type, 'gift');
  assert.equal(s.prizes[0].value, 1);
  assert.equal(s.prizes[0].minOrder, 0);
  assert.equal(playPrizeLabel(s.prizes[0]), 'SILVER COIN');
  assert.equal(playPrizeLabel({ ...s.prizes[0], label: '' }), 'FREE GIFT');
  assert.match(playPrizeTerms(s.prizes[0]), /15 days/);
});

test('checkGiftAddress: cleans the phone, needs a real PIN and the key lines', () => {
  const good = { name: ' Vanitha ', phone: '+91 98480 12345', line1: '12-3 Temple Street', line2: '', city: 'Hyderabad', state: 'Telangana', pincode: '500001' };
  const r = checkGiftAddress(good);
  assert.equal(r.ok, true);
  if (r.ok === true) {
    assert.equal(r.address.phone, '9848012345');
    assert.equal(r.address.name, 'Vanitha');
  }
  assert.equal(checkGiftAddress({ ...good, phone: '12345' }).ok, false);
  assert.equal(checkGiftAddress({ ...good, pincode: '012345' }).ok, false);
  assert.equal(checkGiftAddress({ ...good, line1: 'ab' }).ok, false);
  assert.equal(checkGiftAddress({ ...good, city: '' }).ok, false);
  assert.equal(checkGiftAddress(null).ok, false);
});

test('slot: defaults give a product 3% of the time, costly (₹1500+) only 1% of wins', () => {
  const s = normalisePlaySettings(null);
  assert.equal(s.slotWinPercent, 3);
  assert.equal(s.slotCostlyAbove, 1500);
  assert.equal(s.slotCostlyPercent, 1);
  const items = [
    { id: 'a', name: 'A', price: 499, image: 'a.jpg' },
    { id: 'b', name: 'B', price: 2499, image: 'b.jpg' },
    { id: 'c', name: 'C', price: 899, image: 'c.jpg' },
  ];
  const seq = (...v: number[]) => () => v.shift() ?? 0;
  assert.equal(drawSlotProduct(s, items, seq(30)), -1, 'roll 30/1000 is past 3%: no win');
  assert.equal(drawSlotProduct(s, items, seq(29, 500, 1)), 2, 'a win, not costly: second cheap product');
  assert.equal(drawSlotProduct(s, items, seq(0, 9, 0)), 1, 'costly roll under 1%: the ₹2499 product');
  assert.equal(drawSlotProduct(s, [], seq(0)), -1, 'no products: no win');
  // Only costly products and a cheap roll: no win, so costly items stay rare.
  assert.equal(drawSlotProduct(s, [items[1]], seq(0, 500, 0)), -1);
  // Costly roll but no costly products: a cheap one instead.
  assert.equal(drawSlotProduct(s, [items[0]], seq(0, 0, 0)), 0);
});

test('slot: settings are clamped and 0% never wins', () => {
  const s = normalisePlaySettings({ slotWinPercent: 90, slotCostlyPercent: -5, slotClaimDays: 0 });
  assert.equal(s.slotWinPercent, 50);
  assert.equal(s.slotCostlyPercent, 0);
  assert.ok(s.slotClaimDays >= 1);
  const none = normalisePlaySettings({ slotWinPercent: 0 });
  assert.equal(drawSlotProduct(none, [{ id: 'a', name: 'A', price: 10, image: 'a' }], () => 0), -1);
});
