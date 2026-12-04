# Play & Win (spin wheel + slot machine) design, 2026-12-04

Client: Vanitha, voice note "update" (4 Dec) + Swiggy reference video: after an order the customer plays a
game (spin the wheel or slot machine) and wins an offer card (title, code with Copy, Apply now, Play again).
Owner rule: Claude decides; no approval gate.

## Decisions
- **One chance per paid order.** Online-paid (payments/<rzp> exists, same uid, not dealer-priced), order not
  cancelled/returned/refunded, amount paid >= `minOrder`, placed after the switch was turned on, and played
  within `playDays` of the order. Right after payment, like Swiggy (no wait for delivery).
- **Prize = a personal discount coupon** on the next order (Swiggy-style voucher). Admin sets prize rows:
  label, percent|flat, value, min order, max discount, valid days, weight; plus a "better luck" weight.
  Coupons cost nothing until used, so giving them before delivery is safe. Points prizes stay with the
  existing Scratch & Win (after delivery); not mixed in here.
- **The server draws** (`api/notify-order.ts` action `play-win`, no new function: Hobby limit 12). One
  transaction: checks the order and payment, creates `users/{uid}/playWins/{rzp}` once (a replay returns the
  same result), and on a win creates `coupons/<id>`: unique code `WIN-XXXXXX`, `ownerUid`, `maxUses 1`,
  `perUserLimit 1`, `validTo = now + validDays`, `source: 'play-win'`, not in the banner.
- **Owner-only codes:** `api/create-order.ts` and `validateCoupon` refuse a coupon whose `ownerUid` is someone
  else. Admin Coupons list and the gift-scratch coupon picker hide `source: 'play-win'` coupons.
- **Games are skins over the same draw:** Spin wheel (segments = prize labels + "Try again"), Slot machine
  (3 reels; a win lands three of a kind), Scratch. The animation lands on the server's answer.
- **Where:** `/play` page (chances + history with codes), a sticky "Spin the wheel to win rewards [Spin]" bar
  on the purchase summary, an Account menu link. Admin: Commerce settings > "Play & Win" tab.
- Pure rules in `src/lib/playWin.ts` with a `play-core` block copied into the api by `npm run sync:rewards`
  (parity test). Switch `playWin` in `src/config/features.ts`; runtime setting starts off.

## Not now
Stockist/distributor pages (client: hold). Gift-card or points prizes in the games.
