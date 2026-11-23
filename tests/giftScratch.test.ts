import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GIFT_ID_LENGTH,
  GIFT_ID_RE,
  cleanGiftDraft,
  giftCardLink,
  giftCardView,
  giftPrizeSummary,
  giftShareText,
  newGiftCardId,
  readGiftCard,
  waPhone,
  whatsappShareUrl,
  type GiftCardDraft,
} from '../src/lib/giftScratch.ts';

test('waPhone: Indian mobiles get 91, empty is allowed, junk is refused', () => {
  assert.equal(waPhone(''), '');
  assert.equal(waPhone('   '), '');
  assert.equal(waPhone('70000 11111'), '917000011111');
  assert.equal(waPhone('07000011111'), '917000011111');
  assert.equal(waPhone('+91 70000-11111'), '917000011111');
  assert.equal(waPhone('+1 415 555 0100'), '14155550100');
  assert.equal(waPhone('12345'), null);
  assert.equal(waPhone('abc'), null);
  assert.equal(waPhone('1234567890123456'), null);
});

test('newGiftCardId: 24 base62 characters, random each time', () => {
  const a = newGiftCardId();
  const b = newGiftCardId();
  assert.equal(a.length, GIFT_ID_LENGTH);
  assert.match(a, GIFT_ID_RE);
  assert.notEqual(a, b);
  // Bytes 248..255 are skipped so every character is equally likely.
  const fixed = new Uint8Array(GIFT_ID_LENGTH * 2).fill(250);
  fixed.fill(0, GIFT_ID_LENGTH);
  const fromFixed = newGiftCardId(fixed);
  assert.equal(fromFixed, newGiftCardId(new Uint8Array(GIFT_ID_LENGTH)));
  assert.equal(new Set(fromFixed).size, 1);
});

test('giftCardLink and the WhatsApp share url', () => {
  assert.equal(giftCardLink('abc', 'https://www.iconoiq.com/'), 'https://www.iconoiq.com/scratch/abc');
  const text = giftShareText({ recipientName: ' Lakshmi ' }, 'https://x.test/scratch/abc', 'ICONOIQ');
  assert.match(text, /^Hi Lakshmi! ICONOIQ has sent you a scratch card/);
  assert.ok(text.endsWith('https://x.test/scratch/abc'));
  assert.match(giftShareText({ recipientName: '' }, 'L', 'S'), /^Hi! S has sent/);
  assert.equal(whatsappShareUrl('a b&c'), 'https://wa.me/?text=a%20b%26c');
  assert.equal(whatsappShareUrl('hi', '917000011111'), 'https://wa.me/917000011111?text=hi');
});

test('readGiftCard: normalises a stored card and drops unusable ones', () => {
  const card = readGiftCard('id1', {
    recipientName: '  Ravi ',
    prizeType: 'coupon',
    couponCode: 'save10',
    couponHeadline: '10% OFF',
    status: 'active',
    createdAt: { toMillis: () => 1000 },
    scratchedAt: null,
  });
  assert.ok(card);
  assert.equal(card.recipientName, 'Ravi');
  assert.equal(card.couponCode, 'SAVE10');
  assert.equal(card.createdAtMs, 1000);
  assert.equal(card.scratchedAtMs, 0);
  assert.equal(giftCardView(card), 'new');
  assert.equal(giftPrizeSummary(card), '10% OFF with code SAVE10');

  assert.equal(readGiftCard('x', null), null);
  assert.equal(readGiftCard('x', { prizeType: 'cash', prizeText: 'a' }), null);
  assert.equal(readGiftCard('x', { prizeType: 'coupon', couponCode: '' }), null);
  assert.equal(readGiftCard('x', { prizeType: 'text', prizeText: '  ' }), null);
  // Anything but 'active' is treated as switched off.
  assert.equal(readGiftCard('x', { prizeType: 'text', prizeText: 'Gift', status: 'weird' })?.status, 'disabled');
});

test('giftCardView: off beats scratched', () => {
  assert.equal(giftCardView({ status: 'disabled', scratchedAtMs: 5 }), 'off');
  assert.equal(giftCardView({ status: 'active', scratchedAtMs: 5 }), 'scratched');
});

test('cleanGiftDraft: trims, keeps only the chosen prize, needs a prize', () => {
  const base: GiftCardDraft = {
    recipientName: ' Asha ',
    prizeType: 'coupon',
    couponCode: ' save10 ',
    couponHeadline: '10% OFF',
    couponTerms: 'on orders above ₹999',
    prizeText: 'left over',
    message: 'x'.repeat(300),
  };
  const ok = cleanGiftDraft(base);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.recipientName, 'Asha');
    assert.equal(ok.data.couponCode, 'SAVE10');
    assert.equal(ok.data.prizeText, '');
    assert.equal(ok.data.message.length, 200);
  }
  const text = cleanGiftDraft({ ...base, prizeType: 'text', prizeText: ' Free gift ' });
  assert.equal(text.ok && text.data.couponCode, '');
  assert.equal(text.ok && text.data.prizeText, 'Free gift');
  assert.equal(cleanGiftDraft({ ...base, couponCode: '' }).ok, false);
  assert.equal(cleanGiftDraft({ ...base, prizeType: 'text', prizeText: ' ' }).ok, false);
});
