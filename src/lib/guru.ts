/**
 * Guru Portal rules (client voice note 2026-12-24): academy teachers register
 * their students, pay an admission fee per student first, and the course kit
 * fee later. Pure functions, shared by the page and the server.
 *
 * The marked block is copied into api/notify-order.ts by `npm run sync:rewards`
 * (api/ files import nothing from src/); tests/rewards-parity.test.ts checks it.
 */

// >>> guru-core
/** Rupees per student, until the shop saves its own amount (siteSettings/guruPortal). */
const GURU_ADMISSION_FEE = 190;

interface GuruStudentDetails {
  name: string;
  age: number;
  parentPhone: string;
  parentEmail: string;
  guruName: string;
  productId: string;
}

interface GuruProfileDetails {
  name: string;
  academy: string;
  phone: string;
  city: string;
  partnerCode: string;
}

/** The admission fee in whole rupees: 1 to 10,000, else the default. */
const guruAdmissionFee = (saved: unknown): number => {
  const n = Math.round(Number(saved));
  return Number.isFinite(n) && n >= 1 && n <= 10000 ? n : GURU_ADMISSION_FEE;
};

const guruText = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A 10-digit Indian mobile number, without +91 / 0 and spaces; '' when it is not one. */
const guruPhone = (v: unknown): string => {
  const d = String(v ?? '').replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : '';
};

const guruEmail = (v: unknown): string => {
  const e = String(v ?? '').trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(e) ? e : '';
};

type GuruErrors<T> = Partial<Record<keyof T, string>>;

/** The registration form, cleaned; `errors` says which field to correct. */
const checkGuruStudent = (raw: Record<string, unknown>): { value: GuruStudentDetails; errors: GuruErrors<GuruStudentDetails> } => {
  const age = Number(String(raw.age ?? '').trim() || NaN);
  const value: GuruStudentDetails = {
    name: guruText(raw.name, 60),
    age,
    parentPhone: guruPhone(raw.parentPhone),
    parentEmail: guruEmail(raw.parentEmail),
    guruName: guruText(raw.guruName, 60),
    productId: String(raw.productId ?? '').trim(),
  };
  const errors: GuruErrors<GuruStudentDetails> = {};
  if (value.name.length < 2) errors.name = "Enter the student's name.";
  if (!Number.isInteger(age) || age < 2 || age > 99) errors.age = 'Enter the age in years (2 to 99).';
  if (!value.parentPhone) errors.parentPhone = 'Enter a 10-digit mobile number.';
  if (!value.parentEmail) errors.parentEmail = 'Enter a valid email address.';
  if (value.guruName.length < 2) errors.guruName = 'Enter the Guru name.';
  if (!/^[\w-]{1,128}$/.test(value.productId)) errors.productId = 'Choose the course kit.';
  return { value, errors };
};

/** The teacher's own details. The partner code is optional here; whether it exists is checked by the server. */
const checkGuruProfile = (raw: Record<string, unknown>): { value: GuruProfileDetails; errors: GuruErrors<GuruProfileDetails> } => {
  const value: GuruProfileDetails = {
    name: guruText(raw.name, 60),
    academy: guruText(raw.academy, 80),
    phone: guruPhone(raw.phone),
    city: guruText(raw.city, 60),
    partnerCode: String(raw.partnerCode ?? '').replace(/\s+/g, '').toUpperCase(),
  };
  const errors: GuruErrors<GuruProfileDetails> = {};
  if (value.name.length < 2) errors.name = 'Enter your name.';
  if (value.academy.length < 2) errors.academy = 'Enter the academy name.';
  if (!value.phone) errors.phone = 'Enter a 10-digit mobile number.';
  if (value.city.length < 2) errors.city = 'Enter the city.';
  if (value.partnerCode && !/^[A-Z0-9]{4,16}$/.test(value.partnerCode)) errors.partnerCode = 'Check the code: 4 to 16 letters and numbers.';
  return { value, errors };
};

/** Same child in the same course: registering it again would charge the fee twice. */
const guruStudentKey = (s: { name?: unknown; parentPhone?: unknown; productId?: unknown }): string =>
  [guruText(s.name, 60).toLowerCase(), guruPhone(s.parentPhone), String(s.productId ?? '')].join('|');

interface GuruKitStudent {
  id: string;
  productId: string;
  kitStatus: string;
  kitOrderId?: string | null;
  createdAtMs: number;
}

/**
 * Which students a paid order's kits belong to: at most the quantity bought of
 * each kit. `chosen` = the students ticked in the portal; without them (kits
 * bought straight from the shop) the longest-waiting students registered
 * before the order. Students this order already covers count toward the
 * quantity, so running it again adds nobody.
 */
const planGuruKits = (
  students: GuruKitStudent[],
  items: Array<{ productId?: unknown; quantity?: unknown }>,
  orderId: string,
  chosen: string[] | null,
  orderedAtMs: number,
): string[] => {
  const left = new Map<string, number>();
  for (const it of items || []) {
    const id = String(it?.productId || '');
    const qty = Math.max(0, Math.floor(Number(it?.quantity) || 0));
    if (id) left.set(id, (left.get(id) || 0) + qty);
  }
  for (const s of students) {
    if (s.kitStatus === 'paid' && s.kitOrderId === orderId) left.set(s.productId, (left.get(s.productId) || 0) - 1);
  }
  const waiting = students.filter((s) => s.kitStatus === 'pending');
  const candidates = chosen
    ? waiting.filter((s) => chosen.includes(s.id))
    : waiting.filter((s) => s.createdAtMs <= orderedAtMs);
  const out: string[] = [];
  for (const s of candidates.sort((a, b) => a.createdAtMs - b.createdAtMs)) {
    const n = left.get(s.productId) || 0;
    if (n <= 0) continue;
    left.set(s.productId, n - 1);
    out.push(s.id);
  }
  return out;
};
// <<< guru-core

export { GURU_ADMISSION_FEE, guruAdmissionFee, guruPhone, checkGuruStudent, checkGuruProfile, guruStudentKey, planGuruKits };
export type { GuruStudentDetails, GuruProfileDetails, GuruErrors, GuruKitStudent };
