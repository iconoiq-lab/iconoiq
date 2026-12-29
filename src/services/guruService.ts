import { collection, doc, onSnapshot, query, setDoc, where, type DocumentData } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { BRAND } from '@/config/brand';
import { guruAdmissionFee } from '@/lib/guru';
import { checkoutColor } from '@/lib/lookTokens';
import { loadRazorpayScript, PaymentCancelledError } from '@/services/razorpayService';
import { rewardsAction } from '@/services/rewardsService';

/*
 * Guru Portal data (client voice note 2026-12-24). Everything is written by
 * api/notify-order.ts (action 'guru'); this file reads gurus/<uid> and
 * guruStudents, opens the admission fee payment, and carries the chosen
 * students from the portal to checkout for the course kit fee.
 */

export interface GuruProfile {
  uid: string;
  name: string;
  academy: string;
  phone: string;
  city: string;
  partnerCode: string;
  createdAtMs: number;
}

export interface GuruStudent {
  id: string;
  uid: string;
  name: string;
  age: number;
  parentPhone: string;
  parentEmail: string;
  guruName: string;
  productId: string;
  productName: string;
  admissionFee: number;
  kitPaid: boolean;
  kitOrderId: string;
  createdAtMs: number;
}

const ms = (v: unknown) =>
  typeof (v as { toMillis?: () => number })?.toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : 0;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const toProfile = (id: string, d: DocumentData): GuruProfile => ({
  uid: id,
  name: str(d.name),
  academy: str(d.academy),
  phone: str(d.phone),
  city: str(d.city),
  partnerCode: str(d.partnerCode),
  createdAtMs: ms(d.createdAt),
});

const toStudent = (id: string, d: DocumentData): GuruStudent => ({
  id,
  uid: str(d.uid),
  name: str(d.name),
  age: Number(d.age) || 0,
  parentPhone: str(d.parentPhone),
  parentEmail: str(d.parentEmail),
  guruName: str(d.guruName),
  productId: str(d.productId),
  productName: str(d.productName),
  admissionFee: Number(d.admissionFee) || 0,
  kitPaid: d.kitStatus === 'paid',
  kitOrderId: str(d.kitOrderId),
  createdAtMs: ms(d.createdAt),
});

type Fail = (e: Error) => void;

export const subscribeGuruProfile = (uid: string, cb: (p: GuruProfile | null) => void, fail: Fail) =>
  onSnapshot(doc(db, 'gurus', uid), (s) => cb(s.exists() ? toProfile(s.id, s.data()) : null), fail);

export const subscribeGurus = (cb: (rows: GuruProfile[]) => void, fail: Fail) =>
  onSnapshot(collection(db, 'gurus'), (s) => cb(s.docs.map((d) => toProfile(d.id, d.data())).sort((a, b) => b.createdAtMs - a.createdAtMs)), fail);

/** One teacher's students, or every student (admin) without a uid. Newest first; removed ones are left out. */
export const subscribeGuruStudents = (uid: string | null, cb: (rows: GuruStudent[]) => void, fail: Fail) => {
  const all = collection(db, 'guruStudents');
  return onSnapshot(
    uid ? query(all, where('uid', '==', uid)) : all,
    (s) => cb(s.docs.filter((d) => d.data().status === 'active').map((d) => toStudent(d.id, d.data())).sort((a, b) => b.createdAtMs - a.createdAtMs)),
    fail,
  );
};

const feeRef = () => doc(db, 'siteSettings', 'guruPortal');
export const subscribeGuruFee = (cb: (fee: number) => void) =>
  onSnapshot(feeRef(), (s) => cb(guruAdmissionFee(s.data()?.admissionFee)), () => cb(guruAdmissionFee(undefined)));
export const saveGuruFee = (admissionFee: number) => setDoc(feeRef(), { admissionFee }, { merge: true });

/** The server refused some fields of a form; `errors` names them. */
export class GuruFormError extends Error {
  errors: Record<string, string>;
  constructor(message: string, errors: Record<string, string>) {
    super(message);
    this.name = 'GuruFormError';
    this.errors = errors;
  }
}

async function call(op: string, payload: Record<string, unknown> = {}): Promise<{ state?: string; waiting?: number; admitted?: boolean; razorpayOrderId?: string; keyId?: string; amount?: number }> {
  const r = await rewardsAction({ action: 'guru', op, ...payload });
  if (r.ok) return r.data;
  if (r.data?.errors) throw new GuruFormError(r.detail || 'Please correct the marked fields.', r.data.errors as Record<string, string>);
  throw new Error(r.status ? r.detail || 'Something went wrong. Please try again.' : 'Could not reach the server. Check your connection and try again.');
}

export const saveGuruProfile = (input: Record<string, unknown>) => call('profile', { input });
export const editGuruStudent = (id: string, input: Record<string, unknown>) => call('edit', { id, input });
export const removeGuruStudent = (id: string) => call('remove', { id });
/** Finishes payments whose window was closed too early. Returns how many are still being confirmed. */
export const syncGuruPortal = async (): Promise<number> => Number((await call('sync')).waiting) || 0;

/** Razorpay has the money; ask our server until it sees it too. */
async function confirmAdmission(id: string): Promise<'added' | 'waiting'> {
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    try {
      if ((await call('confirm', { id })).state === 'paid') return 'added';
    } catch {
      // Asked again; opening the portal later also finishes it (syncGuruPortal).
    }
  }
  return 'waiting';
}

/**
 * Register a student: the server checks the details and starts the admission
 * fee, Razorpay's window takes it, and only then the server adds the student.
 * Throws PaymentCancelledError when the window is closed without paying.
 */
export async function payGuruAdmission(
  input: Record<string, unknown>,
  prefill: { name?: string; email?: string; contact?: string },
): Promise<'added' | 'waiting'> {
  const start = await call('admission', { input });
  if (start.admitted) return 'added';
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
      description: `Admission fee: ${String(input.name || '').trim()}`.slice(0, 200),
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
        void confirmAdmission(id).then(resolve);
      },
    });
    // The window stays open after a failed attempt, so a retry can still succeed.
    rzp.on('payment.failed', (response) => {
      lastFailure = response?.error?.description || 'Payment failed. Please try again.';
    });
    rzp.open();
  });
}

// ── The students a course kit order is for ───────────────────────────────────
// Kept for this visit between the portal and checkout; checkout saves the ids
// on the order and the server marks those students paid.

const KITS_KEY = 'iq:guruKits';
interface KitChoice {
  uid: string;
  ids: string[];
  products: string[];
}

export const rememberGuruKits = (choice: KitChoice) => {
  try {
    sessionStorage.setItem(KITS_KEY, JSON.stringify(choice));
  } catch {
    // Private mode: the server then matches the kits to the longest-waiting students.
  }
};

export const rememberedGuruKits = (uid: string): KitChoice | null => {
  try {
    const c = JSON.parse(sessionStorage.getItem(KITS_KEY) || 'null') as KitChoice | null;
    return c && c.uid === uid && Array.isArray(c.ids) && c.ids.length ? { ...c, products: c.products || [] } : null;
  } catch {
    return null;
  }
};

/** The order field for these cart lines, or nothing when none of the chosen kits is in the cart. */
export const guruOrderFields = (uid: string, lines: Array<{ productId: string }>): { guruStudentIds?: string[] } => {
  const c = rememberedGuruKits(uid);
  return c && lines.some((l) => c.products.includes(l.productId)) ? { guruStudentIds: c.ids } : {};
};

export const forgetGuruKits = () => {
  try {
    sessionStorage.removeItem(KITS_KEY);
  } catch {
    // Nothing was kept.
  }
};
