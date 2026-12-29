import { addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, type DocumentData } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { BRAND } from '@/config/brand';
import { guruFees, guruScheme, type GuruAcademyDetails, type GuruFees, type GuruScheme } from '@/lib/guru';
import { checkoutColor } from '@/lib/lookTokens';
import { loadRazorpayScript, PaymentCancelledError } from '@/services/razorpayService';
import { rewardsAction } from '@/services/rewardsService';

/*
 * Guru Portal data (client voice notes 2026-12-24 and 2026-12-29). Academies,
 * students, registrations, purchases and bills are written by
 * api/notify-order.ts (action 'guru'); this file reads them, asks for changes
 * and opens the registration payment. Schemes, the fee and the margin are the
 * admin's own settings, written here.
 */

export interface GuruAcademy extends GuruAcademyDetails {
  uid: string;
  loginId: string;
  active: boolean;
  createdAtMs: number;
}

export interface GuruCourse {
  productId: string;
  name: string;
  orderId: string;
  free: boolean;
}

export interface GuruStudent {
  id: string;
  uid: string;
  studentNo: string;
  name: string;
  age: number;
  email: string;
  parentName: string;
  phone: string;
  registered: boolean;
  billId: string;
  courses: GuruCourse[];
  createdAtMs: number;
}

export interface GuruBill {
  id: string;
  uid: string;
  type: 'registration' | 'course';
  no: string;
  cancelled: boolean;
  guru: { academy: string; name: string; loginId: string; phone: string; city: string };
  students: Array<{ id: string; no: string; name: string }>;
  freeGiven: Array<{ id: string; no: string; name: string }>;
  lines: Array<{ label: string; quantity: number; rate: number; amount: number }>;
  subtotal: number;
  discount: number;
  discountPercent: number;
  discountCode: string;
  delivery: number;
  tax: number;
  taxPercent: number;
  rewards: number;
  total: number;
  paymentId: string;
  orderId: string;
  orderNo: string;
  productId: string;
  productName: string;
  scheme: string;
  paidKits: number;
  freeKits: number;
  kitsToGive: number;
  gift: string;
  incentive: { percent: number; amount: number; to: string } | null;
  paidTwice: string[];
  createdAtMs: number;
}

/** Who gets what of one purchase: admins only. */
export interface GuruSplit {
  guruPercent: number;
  guruAmount: number;
  incentivePercent: number;
  incentiveAmount: number;
  partnerPercent: number;
  partnerAmount: number;
  partnerName: string;
}

const ms = (v: unknown) =>
  typeof (v as { toMillis?: () => number })?.toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : 0;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => Number(v) || 0;
const list = (v: unknown): DocumentData[] => (Array.isArray(v) ? v : []);
const people = (v: unknown) => list(v).map((s) => ({ id: str(s.id), no: str(s.no), name: str(s.name) }));

const toAcademy = (id: string, d: DocumentData): GuruAcademy => ({
  uid: id,
  loginId: str(d.loginId),
  academy: str(d.academy),
  name: str(d.name),
  phone: str(d.phone),
  city: str(d.city),
  partnerCode: str(d.partnerCode),
  incentiveOn: d.incentiveOn === true,
  incentivePercent: num(d.incentivePercent),
  incentiveFor: str(d.incentiveFor),
  active: d.status === 'active',
  createdAtMs: ms(d.createdAt),
});

const toStudent = (id: string, d: DocumentData): GuruStudent => ({
  id,
  uid: str(d.uid),
  studentNo: str(d.studentNo),
  name: str(d.name),
  age: num(d.age),
  email: str(d.email),
  parentName: str(d.parentName),
  phone: str(d.phone),
  registered: d.stage === 'registered',
  billId: str(d.billId),
  courses: Object.entries((d.courses || {}) as Record<string, DocumentData>)
    .map(([productId, c]) => ({ productId, name: str(c.name), orderId: str(c.orderId), free: c.free === true, at: ms(c.at) }))
    .sort((a, b) => a.at - b.at),
  createdAtMs: ms(d.createdAt),
});

const toBill = (id: string, d: DocumentData): GuruBill => ({
  id,
  uid: str(d.uid),
  type: d.type === 'course' ? 'course' : 'registration',
  no: str(d.no),
  cancelled: d.status === 'cancelled',
  guru: { academy: str(d.guru?.academy), name: str(d.guru?.name), loginId: str(d.guru?.loginId), phone: str(d.guru?.phone), city: str(d.guru?.city) },
  students: people(d.students),
  freeGiven: people(d.freeGiven),
  lines: list(d.lines).map((l) => ({ label: str(l.label), quantity: num(l.quantity), rate: num(l.rate), amount: num(l.amount) })),
  subtotal: num(d.subtotal),
  discount: num(d.discount),
  discountPercent: num(d.discountPercent),
  discountCode: str(d.discountCode),
  delivery: num(d.delivery),
  tax: num(d.tax),
  taxPercent: num(d.taxPercent),
  rewards: num(d.rewards),
  total: num(d.total),
  paymentId: str(d.paymentId),
  orderId: str(d.orderId),
  orderNo: str(d.orderNo),
  productId: str(d.productId),
  productName: str(d.productName),
  scheme: str(d.scheme),
  paidKits: num(d.paidKits),
  freeKits: num(d.freeKits),
  kitsToGive: num(d.kitsToGive),
  gift: str(d.gift),
  incentive: d.incentive ? { percent: num(d.incentive.percent), amount: num(d.incentive.amount), to: str(d.incentive.to) } : null,
  paidTwice: list(d.paidTwice).map(String),
  createdAtMs: ms(d.createdAt),
});

type Fail = (e: Error) => void;
const newest = <T extends { createdAtMs: number }>(rows: T[]) => rows.sort((a, b) => b.createdAtMs - a.createdAtMs);

/** Teacher records of the first portal (no loginId) hang on shop accounts: they are not academies. */
const isAcademy = (d: Record<string, unknown>) => !!d.loginId && d.status !== 'deleted';

/** The signed-in academy; null when this account is not one. */
export const subscribeGuruAcademy = (uid: string, cb: (a: GuruAcademy | null) => void, fail: Fail) =>
  onSnapshot(doc(db, 'gurus', uid), (s) => cb(s.exists() && isAcademy(s.data()) ? toAcademy(s.id, s.data()) : null), fail);

export const subscribeGuruAcademies = (cb: (rows: GuruAcademy[]) => void, fail: Fail) =>
  onSnapshot(collection(db, 'gurus'), (s) => cb(newest(s.docs.filter((d) => isAcademy(d.data())).map((d) => toAcademy(d.id, d.data())))), fail);

const mine = (name: string, uid: string | null) => (uid ? query(collection(db, name), where('uid', '==', uid)) : collection(db, name));

/** One academy's students, or every student (admin) without a uid. Newest first; removed ones are left out. */
export const subscribeGuruStudents = (uid: string | null, cb: (rows: GuruStudent[]) => void, fail: Fail) =>
  onSnapshot(mine('guruStudents', uid), (s) => cb(newest(s.docs.filter((d) => d.data().status === 'active').map((d) => toStudent(d.id, d.data())))), fail);

export const subscribeGuruBills = (uid: string | null, cb: (rows: GuruBill[]) => void, fail: Fail) =>
  onSnapshot(mine('guruBills', uid), (s) => cb(newest(s.docs.map((d) => toBill(d.id, d.data())))), fail);

export const subscribeGuruBill = (id: string, cb: (b: GuruBill | null) => void, fail: Fail) =>
  onSnapshot(doc(db, 'guruBills', id), (s) => cb(s.exists() ? toBill(s.id, s.data()) : null), fail);

/** Admin: the margin split of every paid purchase, by order id. */
export const subscribeGuruSplits = (cb: (rows: Map<string, GuruSplit>) => void, fail: Fail) =>
  onSnapshot(query(collection(db, 'guruPurchases'), where('status', '==', 'paid')), (s) => cb(new Map(s.docs.map((d) => [str(d.data().orderId), d.data().split as GuruSplit]))), fail);

// ── Schemes and settings ─────────────────────────────────────────────────────

export const subscribeGuruSchemes = (cb: (rows: GuruScheme[]) => void, fail: Fail) =>
  onSnapshot(
    collection(db, 'guruSchemes'),
    (s) => cb(s.docs.map((d) => guruScheme(d.id, d.data())).filter((x): x is GuruScheme => !!x).sort((a, b) => a.buy - b.buy || a.name.localeCompare(b.name))),
    fail,
  );
export const saveGuruScheme = async ({ id, ...scheme }: GuruScheme) => {
  if (id) await updateDoc(doc(db, 'guruSchemes', id), { ...scheme, updatedAt: serverTimestamp() });
  else await addDoc(collection(db, 'guruSchemes'), { ...scheme, createdAt: serverTimestamp() });
};
export const deleteGuruScheme = (id: string) => deleteDoc(doc(db, 'guruSchemes', id));

export interface GuruFeeSettings {
  admissionFee: number;
  taxOn: boolean;
  taxPercent: number;
}
const feeRef = () => doc(db, 'siteSettings', 'guruPortal');
/** What registration costs now. */
export const subscribeGuruFees = (cb: (fees: GuruFees) => void) => onSnapshot(feeRef(), (s) => cb(guruFees(s.data())), () => cb(guruFees(null)));
/** Admin: the settings as saved (the tax percentage stays while tax is off). */
export const subscribeGuruFeeSettings = (cb: (s: GuruFeeSettings) => void, fail: Fail) =>
  onSnapshot(feeRef(), (s) => cb({ admissionFee: guruFees(s.data()).fee, taxOn: s.data()?.taxOn === true, taxPercent: num(s.data()?.taxPercent) }), fail);
export const saveGuruFeeSettings = (s: GuruFeeSettings) => setDoc(feeRef(), { ...s }, { merge: true });

/** The overall margin shared per course, in percent. Admins only (admin/guru). */
export const GURU_MARGIN = 65;
const marginRef = () => doc(db, 'admin', 'guru');
export const subscribeGuruMargin = (cb: (margin: number) => void, fail: Fail) => onSnapshot(marginRef(), (s) => cb(num(s.data()?.margin) || GURU_MARGIN), fail);
export const saveGuruMargin = (margin: number) => setDoc(marginRef(), { margin }, { merge: true });

// ── Server calls ─────────────────────────────────────────────────────────────

/** The server refused some fields of a form; `errors` names them. */
export class GuruFormError extends Error {
  errors: Record<string, string>;
  constructor(message: string, errors: Record<string, string>) {
    super(message);
    this.name = 'GuruFormError';
    this.errors = errors;
  }
}

interface Reply {
  state?: string;
  waiting?: number;
  registered?: boolean | number;
  billId?: string;
  razorpayOrderId?: string;
  keyId?: string;
  amount?: number;
  studentNo?: string;
}
async function call(op: string, payload: Record<string, unknown> = {}): Promise<Reply> {
  const r = await rewardsAction({ action: 'guru', op, ...payload });
  if (r.ok) return r.data as Reply;
  if (r.data?.errors) throw new GuruFormError(r.detail || 'Please correct the marked fields.', r.data.errors as Record<string, string>);
  throw new Error(r.status ? r.detail || 'Something went wrong. Please try again.' : 'Could not reach the server. Check your connection and try again.');
}

type Input = Record<string, unknown>;
export const createGuruAcademy = (input: Input, password: string) => call('academy-create', { input, password });
export const editGuruAcademy = (uid: string, input: Input) => call('academy-edit', { uid, input });
export const setGuruPassword = (uid: string, password: string) => call('academy-password', { uid, password });
export const setGuruActive = (uid: string, active: boolean) => call('academy-status', { uid, status: active ? 'active' : 'inactive' });
export const deleteGuruAcademy = (uid: string) => call('academy-delete', { uid });

export const enrollGuruStudent = async (input: Input) => String((await call('enroll', { input })).studentNo);
export const editGuruStudent = (id: string, input: Input) => call('edit', { id, input });
export const removeGuruStudent = (id: string) => call('remove', { id });
/** Keeps the chosen students, course and scheme for the checkout that follows. */
export const startGuruCourse = (productId: string, ids: string[], schemeId: string) => call('course', { productId, ids, schemeId });
export const giveGuruKits = (billId: string, ids: string[]) => call('give', { id: billId, ids });
/** Finishes payments whose window was closed too early. Returns how many are still being confirmed. */
export const syncGuruPortal = async (): Promise<number> => Number((await call('sync')).waiting) || 0;

export interface RegistrationResult {
  /** 'waiting' = the bank has not confirmed yet; opening the portal later finishes it. */
  state: 'registered' | 'waiting';
  billId: string;
}

/** Razorpay has the money; ask our server until it sees it too. */
async function confirmRegistration(billId: string): Promise<RegistrationResult> {
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    try {
      if ((await call('confirm', { id: billId })).state === 'paid') return { state: 'registered', billId };
    } catch {
      // Asked again; opening the portal later also finishes it (syncGuruPortal).
    }
  }
  return { state: 'waiting', billId };
}

/**
 * Register the ticked students: the server starts one payment for all of them,
 * Razorpay's window takes it, and only then they are registered and billed.
 * Throws PaymentCancelledError when the window is closed without paying.
 */
export async function payGuruRegistration(ids: string[], prefill: { name?: string; contact?: string }): Promise<RegistrationResult> {
  const start = await call('register', { ids });
  if (start.registered) return { state: 'registered', billId: String(start.billId) };
  await loadRazorpayScript();
  if (!window.Razorpay) throw new Error('Razorpay checkout is unavailable. Please try again.');
  const id = String(start.razorpayOrderId);
  return new Promise((resolve, reject) => {
    let paying = false;
    let lastFailure = '';
    const rzp = new window.Razorpay!({
      key: start.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: start.amount,
      currency: 'INR',
      order_id: id,
      name: BRAND.name,
      description: `Student registration (${ids.length})`,
      image: new URL('/icon-192.png', window.location.origin).href,
      prefill,
      theme: { color: checkoutColor() },
      timeout: 15 * 60,
      modal: {
        ondismiss: () => {
          if (!paying) reject(lastFailure ? new Error(lastFailure) : new PaymentCancelledError());
        },
      },
      handler: () => {
        paying = true;
        void confirmRegistration(id).then(resolve);
      },
    });
    // The window stays open after a failed attempt, so a retry can still succeed.
    rzp.on('payment.failed', (response) => {
      lastFailure = response?.error?.description || 'Payment failed. Please try again.';
    });
    rzp.open();
  });
}
