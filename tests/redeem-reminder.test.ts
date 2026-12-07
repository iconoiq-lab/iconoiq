import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addGiftPrize, cleanGiftPrizes, GIFT_PRIZE_MAX_AGE_MS, reminderLines, reminderPillText } from '../src/lib/redeemReminder.ts';

const NOW = 1_800_000_000_000;
const coupon = { id: 'abc', prizeType: 'coupon' as const, couponCode: 'GIFT100', couponHeadline: '₹100 off', prizeText: '' };

test('no points and no gift = no reminder', () => {
  assert.deepEqual(reminderLines({ points: 0, pointValue: 2, gifts: [] }), []);
  assert.deepEqual(reminderLines({ points: 0.6, pointValue: 2, gifts: [] }), []);
  assert.equal(reminderPillText([]), '');
});

test('points show with their rupee worth', () => {
  const lines = reminderLines({ points: 90, pointValue: 2, gifts: [] });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].title, '90 points to redeem');
  assert.match(lines[0].detail, /₹180/);
  assert.equal(reminderPillText(lines), '90 points to redeem');
  assert.equal(reminderLines({ points: 1, pointValue: 2, gifts: [] })[0].title, '1 point to redeem');
});

test('a gift coupon shows its code; two rewards say so on the pill', () => {
  const gifts = addGiftPrize([], coupon, NOW);
  const only = reminderLines({ points: 0, pointValue: 2, gifts });
  assert.equal(only[0].code, 'GIFT100');
  assert.equal(reminderPillText(only), 'You have a gift to redeem');
  const both = reminderLines({ points: 40, pointValue: 2, gifts });
  assert.equal(both[0].key, 'points');
  assert.equal(reminderPillText(both), '2 rewards to redeem');
});

test('saved gifts: one per card, bad and old entries dropped', () => {
  let list = addGiftPrize([], coupon, NOW);
  list = addGiftPrize(list, coupon, NOW + 5);
  assert.equal(list.length, 1);
  assert.equal(list[0].savedAtMs, NOW, 'keeps the first saved time');
  const raw = [
    ...list,
    { id: 'old', prizeType: 'text', prizeText: 'Free gift', savedAtMs: NOW - GIFT_PRIZE_MAX_AGE_MS - 1 },
    { id: 'nocode', prizeType: 'coupon', couponCode: '', savedAtMs: NOW },
    { id: 'x', prizeType: 'cash', savedAtMs: NOW },
    'junk',
    { id: 'txt', prizeType: 'text', prizeText: 'Free bookmark', savedAtMs: NOW + 1 },
  ];
  const clean = cleanGiftPrizes(raw, NOW);
  assert.deepEqual(clean.map((g) => g.id), ['txt', 'abc']);
  assert.deepEqual(cleanGiftPrizes('nope', NOW), []);
});
