import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';

/**
 * giftScratchCards in firestore.rules against the real Firestore emulator.
 * Runs only when FIRESTORE_EMULATOR_HOST is set (a local emulator with a
 * demo- project; nothing live is touched):
 *
 *   firebase emulators:start --only firestore --project demo-iconoiq
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test tests/giftScratchRules.emulator.test.ts
 */

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = 'demo-iconoiq';
const skip = !HOST ? 'FIRESTORE_EMULATOR_HOST is not set' : false;
const apps: FirebaseApp[] = [];

/** A client signed in as `uid`, or signed out when uid is null. */
function as(uid: string | null): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'x' }, `g-${uid ?? 'anon'}-${apps.length}`);
  apps.push(app);
  const db = initializeFirestore(app, {});
  const [host, port] = String(HOST).split(':');
  connectFirestoreEmulator(db, host, Number(port), uid ? { mockUserToken: { user_id: uid, sub: uid } } : undefined);
  return db;
}

async function seed(path: string, fields: Record<string, unknown>) {
  const enc = (v: unknown): unknown => {
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    return { nullValue: null };
  };
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, enc(x)])) }),
  });
  assert.ok(r.ok, `seed ${path}: ${r.status} ${await r.text()}`);
}

const denied = async (p: Promise<unknown>, what: string) => {
  await assert.rejects(p, (e: { code?: string }) => e.code === 'permission-denied', what);
};

const ACTIVE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OFF = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const DONE = 'cccccccccccccccccccccccc';
const card = { recipientName: 'Asha', prizeType: 'text', prizeText: 'Free gift', status: 'active', createdBy: 'boss', scratchedAt: null };

let anon: Firestore;
let customer: Firestore;
let admin: Firestore;

before(async () => {
  if (skip) return;
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await seed('users/boss', { role: 'admin' });
  await seed('users/cust', { role: 'customer' });
  await seed(`giftScratchCards/${ACTIVE}`, card);
  await seed(`giftScratchCards/${OFF}`, { ...card, status: 'disabled' });
  await seed(`giftScratchCards/${DONE}`, { ...card, scratchedAt: 1 });
  anon = as(null);
  customer = as('cust');
  admin = as('boss');
});

after(async () => {
  await Promise.all(apps.map((a) => deleteApp(a)));
});

test('anyone with the id can read one card; only admins list', { skip }, async () => {
  assert.equal((await getDoc(doc(anon, 'giftScratchCards', ACTIVE))).data()?.prizeText, 'Free gift');
  await denied(getDocs(collection(anon, 'giftScratchCards')), 'signed-out list');
  await denied(getDocs(collection(customer, 'giftScratchCards')), 'customer list');
  assert.equal((await getDocs(collection(admin, 'giftScratchCards'))).size, 3);
});

test('only admins create, with a long id, status active, themselves as creator', { skip }, async () => {
  const fresh = { ...card, createdAt: serverTimestamp() };
  await denied(setDoc(doc(anon, 'giftScratchCards', 'dddddddddddddddddddddddd'), fresh), 'signed-out create');
  await denied(setDoc(doc(customer, 'giftScratchCards', 'dddddddddddddddddddddddd'), { ...fresh, createdBy: 'cust' }), 'customer create');
  await denied(setDoc(doc(admin, 'giftScratchCards', 'short'), fresh), 'short id');
  await denied(setDoc(doc(admin, 'giftScratchCards', 'eeeeeeeeeeeeeeeeeeeeeeee'), { ...fresh, createdBy: 'someone' }), 'other creator');
  await denied(setDoc(doc(admin, 'giftScratchCards', 'eeeeeeeeeeeeeeeeeeeeeeee'), { ...fresh, scratchedAt: 5 }), 'pre-scratched');
  await denied(setDoc(doc(admin, 'giftScratchCards', 'eeeeeeeeeeeeeeeeeeeeeeee'), { ...fresh, prizeType: 'cash' }), 'unknown prize type');
  await setDoc(doc(admin, 'giftScratchCards', 'ffffffffffffffffffffffff'), fresh);
});

test('the public page stamps scratchedAt once, with the server time, and nothing else', { skip }, async () => {
  await denied(updateDoc(doc(anon, 'giftScratchCards', ACTIVE), { scratchedAt: new Date(2020, 0, 1) }), 'client time');
  await denied(updateDoc(doc(anon, 'giftScratchCards', ACTIVE), { scratchedAt: serverTimestamp(), prizeText: 'iPhone' }), 'extra field');
  await denied(updateDoc(doc(anon, 'giftScratchCards', ACTIVE), { status: 'active' , prizeText: 'iPhone' }), 'prize change');
  await denied(updateDoc(doc(anon, 'giftScratchCards', OFF), { scratchedAt: serverTimestamp() }), 'switched-off card');
  await denied(updateDoc(doc(anon, 'giftScratchCards', DONE), { scratchedAt: serverTimestamp() }), 'already scratched');
  await updateDoc(doc(anon, 'giftScratchCards', ACTIVE), { scratchedAt: serverTimestamp() });
  await denied(updateDoc(doc(customer, 'giftScratchCards', ACTIVE), { scratchedAt: serverTimestamp() }), 'second scratch');
});

test('only admins switch off or delete', { skip }, async () => {
  await denied(updateDoc(doc(anon, 'giftScratchCards', DONE), { status: 'disabled' }), 'signed-out switch off');
  await denied(updateDoc(doc(customer, 'giftScratchCards', DONE), { status: 'active' }), 'customer switch');
  await denied(deleteDoc(doc(customer, 'giftScratchCards', DONE)), 'customer delete');
  await updateDoc(doc(admin, 'giftScratchCards', DONE), { status: 'disabled' });
  await deleteDoc(doc(admin, 'giftScratchCards', DONE));
});
