import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';

/**
 * The Guru Portal's firestore.rules against the real Firestore emulator (see
 * partnerRules.emulator.test.ts for how to start it). Nothing live is touched.
 */

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = 'demo-iconoiq';
const skip = !HOST ? 'FIRESTORE_EMULATOR_HOST is not set' : false;
const apps: FirebaseApp[] = [];

function as(uid: string | null): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'x' }, `g-${uid}-${apps.length}`);
  apps.push(app);
  const db = initializeFirestore(app, {});
  const [host, port] = String(HOST).split(':');
  connectFirestoreEmulator(db, host, Number(port), uid ? { mockUserToken: { user_id: uid, sub: uid } } : {});
  return db;
}

/** Rules-bypassing write (the emulator's "owner" token), for seeding. */
async function seed(path: string, fields: Record<string, string | number>) {
  const enc = (v: string | number) => (typeof v === 'string' ? { stringValue: v } : { integerValue: String(v) });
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

let guru: Firestore;
let other: Firestore;
let guest: Firestore;
let admin: Firestore;

before(async () => {
  if (skip) return;
  await seed('users/boss', { role: 'admin' });
  await seed('users/guru1', { role: 'user' });
  await seed('users/guru2', { role: 'user' });
  await seed('gurus/guru1', { uid: 'guru1', name: 'Lakshmi' });
  await seed('guruStudents/s1', { uid: 'guru1', name: 'Asha', stage: 'enrolled' });
  await seed('guruStudents/s2', { uid: 'guru2', name: 'Bala', stage: 'enrolled' });
  await seed('guruAdmissions/a1', { uid: 'guru1', state: 'started' });
  await seed('siteSettings/guruPortal', { admissionFee: 190 });
  await seed('guruBills/b1', { uid: 'guru1', total: 190 });
  await seed('guruPurchases/p1', { uid: 'guru1', partnerPercent: 15 });
  await seed('guruCounters/bills', { registration: 1 });
  await seed('guruSchemes/s1', { name: '4+1' });
  await seed('admin/guru', { margin: 65 });
  guru = as('guru1');
  other = as('guru2');
  guest = as(null);
  admin = as('boss');
});

after(async () => {
  await Promise.all(apps.map((a) => deleteApp(a)));
});

test('a guru reads only their own details and students', { skip }, async () => {
  assert.equal((await getDoc(doc(guru, 'gurus/guru1'))).exists(), true);
  const mine = await getDocs(query(collection(guru, 'guruStudents'), where('uid', '==', 'guru1')));
  assert.deepEqual(mine.docs.map((d) => d.id), ['s1']);
  await denied(getDoc(doc(guru, 'guruStudents/s2')), 'another guru\'s student');
  await denied(getDocs(collection(guru, 'guruStudents')), 'every student');
  await denied(getDocs(query(collection(guru, 'guruStudents'), where('uid', '==', 'guru2'))), 'another guru\'s list');
  await denied(getDoc(doc(other, 'gurus/guru1')), 'another guru');
  await denied(getDocs(collection(guru, 'gurus')), 'every guru');
});

test('a guest reads no guru and no student', { skip }, async () => {
  await denied(getDoc(doc(guest, 'gurus/guru1')), 'guru');
  await denied(getDoc(doc(guest, 'guruStudents/s1')), 'student');
  await denied(getDocs(collection(guest, 'guruStudents')), 'students');
});

test('nobody adds, pays off, edits or removes a student from the browser', { skip }, async () => {
  await denied(setDoc(doc(guru, 'guruStudents/new'), { uid: 'guru1', name: 'Free', stage: 'enrolled' }), 'add without paying');
  await denied(updateDoc(doc(guru, 'guruStudents/s1'), { stage: 'registered' }), 'register without paying');
  await denied(deleteDoc(doc(guru, 'guruStudents/s1')), 'remove');
  await denied(setDoc(doc(guru, 'gurus/guru1'), { uid: 'guru1', name: 'X' }), 'profile');
  await denied(updateDoc(doc(admin, 'guruStudents/s1'), { stage: 'registered' }), 'the admin too: server only');
});

test('a started, unpaid admission is server-only', { skip }, async () => {
  await denied(getDoc(doc(guru, 'guruAdmissions/a1')), 'read');
  await denied(getDoc(doc(admin, 'guruAdmissions/a1')), 'admin read');
  await denied(setDoc(doc(guru, 'guruAdmissions/a2'), { uid: 'guru1' }), 'write');
});

test('the admin reads everything and alone sets the admission fee', { skip }, async () => {
  assert.equal((await getDocs(collection(admin, 'guruStudents'))).size, 2);
  assert.equal((await getDocs(collection(admin, 'gurus'))).size, 1);
  await denied(setDoc(doc(guru, 'siteSettings/guruPortal'), { admissionFee: 1 }), 'guru lowers the fee');
  await setDoc(doc(admin, 'siteSettings/guruPortal'), { admissionFee: 200 });
  assert.equal((await getDoc(doc(guru, 'siteSettings/guruPortal'))).data()?.admissionFee, 200);
});

test('a guru reads only their own bills and never the margin split', { skip }, async () => {
  assert.equal((await getDoc(doc(guru, 'guruBills/b1'))).exists(), true);
  assert.equal((await getDocs(query(collection(guru, 'guruBills'), where('uid', '==', 'guru1')))).size, 1);
  await denied(getDoc(doc(other, 'guruBills/b1')), "another guru's bill");
  await denied(getDocs(collection(guru, 'guruBills')), 'every bill');
  await denied(setDoc(doc(guru, 'guruBills/b2'), { uid: 'guru1' }), 'a made-up bill');
  await denied(getDoc(doc(guru, 'guruPurchases/p1')), 'the split');
  await denied(getDocs(query(collection(guru, 'guruPurchases'), where('uid', '==', 'guru1'))), 'the splits');
  await denied(setDoc(doc(guru, 'guruPurchases/p2'), { uid: 'guru1' }), 'a made-up purchase');
  await denied(getDoc(doc(guru, 'admin/guru')), 'the margin');
  await denied(getDoc(doc(guru, 'guruCounters/bills')), 'the bill counter');
  assert.equal((await getDocs(collection(admin, 'guruPurchases'))).size, 1);
  assert.equal((await getDocs(collection(admin, 'guruBills'))).size, 1);
});

test('schemes are seen by academies only and made by the admin only', { skip }, async () => {
  assert.equal((await getDocs(collection(guru, 'guruSchemes'))).size, 1);
  await denied(getDocs(collection(other, 'guruSchemes')), 'an ordinary customer');
  await denied(getDocs(collection(guest, 'guruSchemes')), 'a guest');
  await denied(setDoc(doc(guru, 'guruSchemes/s2'), { name: '1+9', active: true }), 'guru makes a scheme');
  await setDoc(doc(admin, 'guruSchemes/s2'), { name: '1+1', active: false });
  await deleteDoc(doc(admin, 'guruSchemes/s2'));
  await setDoc(doc(admin, 'admin/guru'), { margin: 60 });
});

test('an order never claims a Guru Portal purchase from the browser', { skip }, async () => {
  const order = { userId: 'guru1', status: 'pending', paymentStatus: 'pending', items: [], total: 900, createdAt: serverTimestamp() };
  await setDoc(doc(guru, 'orders/g-ok'), order);
  await denied(setDoc(doc(guru, 'orders/g-bad'), { ...order, guruPurchaseId: 'p1' }), 'forged link');
  await denied(setDoc(doc(guru, 'orders/g-bad2'), { ...order, guruKit: { freeKits: 9 } }), 'forged free kits');
});
