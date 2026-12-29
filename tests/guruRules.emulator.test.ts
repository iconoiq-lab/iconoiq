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
  await seed('guruStudents/s1', { uid: 'guru1', name: 'Asha', kitStatus: 'pending' });
  await seed('guruStudents/s2', { uid: 'guru2', name: 'Bala', kitStatus: 'pending' });
  await seed('guruAdmissions/a1', { uid: 'guru1', state: 'started' });
  await seed('siteSettings/guruPortal', { admissionFee: 190 });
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
  await denied(setDoc(doc(guru, 'guruStudents/new'), { uid: 'guru1', name: 'Free', kitStatus: 'pending' }), 'add without paying');
  await denied(updateDoc(doc(guru, 'guruStudents/s1'), { kitStatus: 'paid' }), 'mark the kit paid');
  await denied(deleteDoc(doc(guru, 'guruStudents/s1')), 'remove');
  await denied(setDoc(doc(guru, 'gurus/guru1'), { uid: 'guru1', name: 'X' }), 'profile');
  await denied(updateDoc(doc(admin, 'guruStudents/s1'), { kitStatus: 'paid' }), 'the admin too: server only');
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

test('an order may name its students but never claim their kits are linked', { skip }, async () => {
  const order = { userId: 'guru1', status: 'pending', paymentStatus: 'pending', items: [], total: 900, createdAt: serverTimestamp() };
  await setDoc(doc(guru, 'orders/g-ok'), { ...order, guruStudentIds: ['s1'] });
  await denied(setDoc(doc(guru, 'orders/g-bad'), { ...order, guruStudentIds: ['s1'], guruKitsLinked: ['s1'] }), 'forged link');
});
