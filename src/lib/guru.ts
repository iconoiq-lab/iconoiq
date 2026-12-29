/**
 * Guru Portal rules (client voice notes 2026-12-24 and 2026-12-29): the shop
 * makes a login for each academy; its Guru enrolls students (free), registers
 * them (a fee per student) and then buys their course kits. Three separate
 * stages. Pure functions, shared by the pages and the server.
 *
 * The marked block is copied into api/notify-order.ts by `npm run sync:rewards`
 * (api/ files import nothing from src/); tests/rewards-parity.test.ts checks it.
 */

// >>> guru-core
/** Rupees per student, until the shop saves its own amount (siteSettings/guruPortal). */
const GURU_REGISTRATION_FEE = 190;
/** Students in one registration payment or one course purchase. */
const GURU_MAX_STUDENTS = 100;
/** Academy logins are Firebase email accounts made from the user ID; never mailed. */
const GURU_LOGIN_DOMAIN = 'guru.iconoiq.com';
const GURU_LOGIN_RE = /^[A-Z0-9]{4,16}$/;

const cleanGuruLoginId = (raw: unknown): string => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const guruLoginEmail = (loginId: string): string => `${loginId.trim().toLowerCase()}@${GURU_LOGIN_DOMAIN}`;

const guruRound = (n: number) => Math.round(n * 100) / 100;
/** A percentage above 0 and up to 90, else 0. */
const guruPercent = (v: unknown): number => {
  const n = guruRound(Number(v));
  return Number.isFinite(n) && n > 0 && n <= 90 ? n : 0;
};

interface GuruFees {
  fee: number;
  /** 0 = the shop has not switched tax on. */
  taxPercent: number;
}

/** What registration costs: whole rupees 1 to 10,000 per student, and tax only when the shop switched it on. */
const guruFees = (saved: { admissionFee?: unknown; taxOn?: unknown; taxPercent?: unknown } | null | undefined): GuruFees => {
  const n = Math.round(Number(saved?.admissionFee));
  return {
    fee: Number.isFinite(n) && n >= 1 && n <= 10000 ? n : GURU_REGISTRATION_FEE,
    taxPercent: saved?.taxOn === true ? guruPercent(saved.taxPercent) : 0,
  };
};

const guruRegistrationTotal = (count: number, f: GuruFees): { subtotal: number; tax: number; total: number } => {
  const subtotal = Math.max(0, Math.floor(count)) * f.fee;
  const tax = guruRound((subtotal * f.taxPercent) / 100);
  return { subtotal, tax, total: guruRound(subtotal + tax) };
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

interface GuruStudentDetails {
  name: string;
  age: number;
  email: string;
  parentName: string;
  phone: string;
}

/** The enrollment form, cleaned; `errors` says which field to correct. */
const checkGuruStudent = (raw: Record<string, unknown>): { value: GuruStudentDetails; errors: GuruErrors<GuruStudentDetails> } => {
  const age = Number(String(raw.age ?? '').trim() || NaN);
  const value: GuruStudentDetails = {
    name: guruText(raw.name, 60),
    age,
    email: guruEmail(raw.email),
    parentName: guruText(raw.parentName, 60),
    phone: guruPhone(raw.phone),
  };
  const errors: GuruErrors<GuruStudentDetails> = {};
  if (value.name.length < 2) errors.name = "Enter the student's name.";
  if (!Number.isInteger(age) || age < 2 || age > 99) errors.age = 'Enter the age in years (2 to 99).';
  if (!value.email) errors.email = 'Enter a valid email address.';
  if (value.parentName.length < 2) errors.parentName = "Enter the parent's name.";
  if (!value.phone) errors.phone = 'Enter a 10-digit mobile number.';
  return { value, errors };
};

/** Same child in the same academy: enrolling it again would charge the fee twice. */
const guruStudentKey = (s: { name?: unknown; phone?: unknown }): string => [guruText(s.name, 60).toLowerCase(), guruPhone(s.phone)].join('|');

interface GuruAcademyDetails {
  academy: string;
  name: string;
  phone: string;
  city: string;
  partnerCode: string;
  incentiveOn: boolean;
  incentivePercent: number;
  incentiveFor: string;
}

/** The academy as the shop enters it. Whether the partner code exists is checked by the server. */
const checkGuruAcademy = (raw: Record<string, unknown>): { value: GuruAcademyDetails; errors: GuruErrors<GuruAcademyDetails> } => {
  const value: GuruAcademyDetails = {
    academy: guruText(raw.academy, 80),
    name: guruText(raw.name, 60),
    phone: guruPhone(raw.phone),
    city: guruText(raw.city, 60),
    partnerCode: String(raw.partnerCode ?? '').replace(/\s+/g, '').toUpperCase(),
    incentiveOn: raw.incentiveOn === true,
    incentivePercent: guruPercent(raw.incentivePercent),
    incentiveFor: guruText(raw.incentiveFor, 60),
  };
  const errors: GuruErrors<GuruAcademyDetails> = {};
  if (value.academy.length < 2) errors.academy = 'Enter the academy name.';
  if (value.name.length < 2) errors.name = 'Enter the Guru name.';
  if (!value.phone) errors.phone = 'Enter a 10-digit mobile number.';
  if (value.city.length < 2) errors.city = 'Enter the city.';
  if (value.partnerCode && !GURU_LOGIN_RE.test(value.partnerCode)) errors.partnerCode = 'Check the code: 4 to 16 letters and numbers.';
  if (value.incentiveOn && !value.incentivePercent) errors.incentivePercent = 'Enter the incentive, above 0 and up to 90.';
  return { value, errors };
};

interface GuruScheme {
  id: string;
  name: string;
  /** 'free': buy `buy` kits and get `free` more. 'gift': buy at least `buy` kits and get `gift`. */
  kind: 'free' | 'gift';
  buy: number;
  free: number;
  gift: string;
  active: boolean;
}

const guruScheme = (id: string, raw: Record<string, unknown> | null | undefined): GuruScheme | null => {
  const count = (v: unknown) => Math.min(1000, Math.max(0, Math.floor(Number(v) || 0)));
  const s: GuruScheme = {
    id,
    name: guruText(raw?.name, 60),
    kind: raw?.kind === 'gift' ? 'gift' : 'free',
    buy: count(raw?.buy),
    free: raw?.kind === 'gift' ? 0 : count(raw?.free),
    gift: raw?.kind === 'gift' ? guruText(raw?.gift, 80) : '',
    active: raw?.active === true,
  };
  return s.name.length >= 2 && s.buy >= 1 && (s.kind === 'gift' ? s.gift.length >= 2 : s.free >= 1) ? s : null;
};

/** What a scheme gives on top of the kits that are paid for: 4+1 on 10 paid kits gives 2 free. */
const guruSchemeGives = (s: Pick<GuruScheme, 'kind' | 'buy' | 'free' | 'gift'> | null | undefined, paidKits: number): { freeKits: number; gift: string } => {
  if (!s || s.buy < 1 || paidKits < s.buy) return { freeKits: 0, gift: '' };
  return s.kind === 'gift' ? { freeKits: 0, gift: s.gift } : { freeKits: Math.floor(paidKits / s.buy) * s.free, gift: '' };
};

/** The shared margin of a purchase, in percent and rupees. The incentive is part of the Guru's own share. */
const guruSplit = (i: {
  listValue: number;
  discount: number;
  paidValue: number;
  partnerPercent: number;
  incentivePercent: number;
}): { guruPercent: number; guruAmount: number; incentivePercent: number; incentiveAmount: number; partnerPercent: number; partnerAmount: number } => {
  const guruShare = i.listValue > 0 ? guruRound((i.discount * 100) / i.listValue) : 0;
  const incentive = Math.min(guruPercent(i.incentivePercent), guruShare);
  return {
    guruPercent: guruShare,
    guruAmount: guruRound(i.discount),
    incentivePercent: incentive,
    incentiveAmount: guruRound((i.listValue * incentive) / 100),
    partnerPercent: guruPercent(i.partnerPercent),
    partnerAmount: guruRound((i.paidValue * guruPercent(i.partnerPercent)) / 100),
  };
};
// <<< guru-core

export {
  GURU_REGISTRATION_FEE, GURU_MAX_STUDENTS, GURU_LOGIN_DOMAIN, GURU_LOGIN_RE,
  cleanGuruLoginId, guruLoginEmail, guruPercent, guruFees, guruRegistrationTotal, guruPhone,
  checkGuruStudent, checkGuruAcademy, guruStudentKey, guruScheme, guruSchemeGives, guruSplit,
};
export type { GuruFees, GuruErrors, GuruStudentDetails, GuruAcademyDetails, GuruScheme };

/** Is this account one of the academy logins the shop made? */
export const isGuruLogin = (email: string | null | undefined): boolean => !!email?.endsWith(`@${GURU_LOGIN_DOMAIN}`);
