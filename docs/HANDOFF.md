# Handoff: read this first

ICONOIQ: online store for the client, made from the Dream Team Ecommerce Template (React 18, Vite, TypeScript, Tailwind, shadcn/ui, Firebase, Vercel functions, Razorpay).

This file holds the working state between chats. The working rules live in `~/.claude/CLAUDE.md`, not here. Older state and decisions: `docs/archive/HANDOFF-history-2026-10-22.md` (look, catalogue, R2, Vercel and domain details).

- **At the start of a chat:** read this file, then do the first open item under "Next steps", unless the user asks for something else.
- **At the end of a task:** update "State", "Next steps" and "Last updated".

Last updated: 2026-12-29 (live = 529963f, Guru Portal round 7 part A; rules published first. Signed-in payment steps tested on the local emulators with Razorpay TEST payments, no real payment on live.)

## State

- **Older state** (rounds 1-6, Play & Win, Razorpay live, partners, stockists, admin guide, test data): `docs/archive/HANDOFF-history-2026-12-29.md`. Open it only when a task touches one of those.
- **Guru Portal round 7 part A = LIVE** (client's two voice notes + recording of 2026-12-29). Requirements and design: `docs/specs/guru-portal-round7.md`. `/guru` = academy login (user ID + password made by the admin), dashboard, 1 Student Enrollment, 2 Student Registration, 3 Course Purchase, `/guru/bill/<id>`. Admin > Guru academies (`/admin/gurus`): Academies, Students, Purchases, Schemes, Settings (fee, tax, margin). Replaces round 6.
- **Old round 6 records on live, left alone:** `gurus/<admin uid>` (the client tried the first portal while signed in as admin) and 2 unpaid `guruAdmissions`. A `gurus` record without `loginId` is never an academy (server + admin list ignore it), because "Deactivate" deletes the login behind it. Keep that check.
- **Not made on live yet:** academies and schemes; the client makes them (Claude does not create logins there).
- **Partner commission = % of the price the customer PAID** (since round 4), so 15 % on a Rs 3,000 kit at 50 % off = Rs 225, not 450. The client was told; change only if they ask.
- **Testing without touching live:** `firebase emulators:start --only auth,firestore --project demo-iconoiq`, dev server with `VITE_USE_EMULATORS=1`, `VITE_FIREBASE_PROJECT_ID=demo-iconoiq`, `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`, a made-up service account and the Razorpay TEST keys. `tests/*.emulator.test.ts` EMPTY the emulator database: run them before or after a browser run, not in between. WebKit on Windows needs Firestore long polling against the emulator (live is fine).
- **Unfinished or uncommitted work:** none.
- **How to run and check it:** `npm run dev` (port 5182: `npx vite --port 5182 --strictPort --host 127.0.0.1`); `node scripts/check.mjs` runs tests, build and screenshots.

## Next steps (in order)

| # | Step | Ultracode? | Effort |
|---|---|---|---|
| 1 | Guru Portal part B, one by one: exam section, then hall tickets, then results (`docs/specs/guru-portal-round7.md`, section B). First read the client's reply to part A | No | High |
| 2 | Client's admin sets the Play & Win / Rewards / Partners values (State > Play & Win). Note: free daily games draw from the same prize pool, so a SILVER COIN prize there needs a very low weight (sign-up farming); if the client wants coins only from order games, that is a small code change | No | Low |
| 3 | WhatsApp: put `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_ID` (Meta WhatsApp Business API) on Vercel, redeploy, then switch `whatsappOtp` back on in `src/config/features.ts` | No | Medium |
| 4 | Pre-launch: change the admin@iconoiq.com password, send social links (`BRAND.social`); client content: About story, real product photos, policy review + effective dates | No | Low |

**Message for the next chat:** `Read docs/HANDOFF.md and do Next step 1 (Guru Portal part B: exam section)`.

## Waiting on the client or the user

- GoDaddy nameserver switch.
- The [NEED] list at the end of `PROGRESS.md` (WhatsApp number, public address, hours, social links, launch date, offers).

## Gotchas

- `tests/template-clean.test.ts` fails on any past-client name in a tracked file, docs included: call the other store "the other client store" here.
- `node scripts/check.mjs` takes about 2 minutes and prints two "still the template's" warnings (`replyWithin`, `shipsTo`): expected, the owner's provisional choice.
- `npx tsc -p tsconfig.app.json --noEmit` needs `--ignoreDeprecations 5.0`; 0 type errors since 2026-11-15. `npm run lint`: ~280 old template errors, 265 of them `no-explicit-any`, style only; left on purpose (fixing them in template files makes every template update conflict).
- Firestore rules: deploy with `node scripts/qa/deploy-rules.mjs` (Admin SDK); `npx firebase deploy` fails 403 here.
- Product ids are random: never re-run the full seed (it breaks carts, wishlists and order links); use `--add-missing-products`.
- New Firestore indexes are made in the console (ICONOIQ Chrome, `docs/setup/ICONOIQ_INDEXES.md`): the admin key cannot create them and the CLI login is another account.
- Categories: the slug never changes on rename (the name is copied onto products, coupons, footer links); `order` unset sorts after every numbered one (so `createCategory` saves the others' positions too); seeding only fills an EMPTY collection, so a removed default stays removed; storefront readers drop `hidden`, admin pickers pass `{ includeHidden: true }` (a test checks it).
- A category the admin adds later gets the "more" icon in the strip; give it one in `DEFAULT_ICONS` (`CategoryIconNav.tsx`) or draw one in `IconoIcons.tsx`.
- Dev server port: if 5182 is busy, use another; `check.mjs` uses 5183 for its preview. Dev pages never reach network idle: in Playwright wait for `load` plus a short fixed wait.
- Browsers: creative work and both live admin sessions are in the DREAM TEAM SERVICES Chrome; the client's own accounts (Firebase, Cloudflare, Vercel) in the ICONOIQ Chrome.
- After any push, confirm the build: `gh api repos/iconoiq-lab/iconoiq/commits/<sha>/status` (Vercel's status: "success" = deployed; or Vercel > Deployments "Ready"). The first live-check run can fail at "application saved as pending" (read too early; the script now waits). A push can be silently "Blocked" (Hobby + private repo + non-member commit author). Never write "deployed" from the push alone (lesson 2026-11-06: three deploys were wrongly marked live).
