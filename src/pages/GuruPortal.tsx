// ============================================
// GURU PORTAL (/guru): an academy signs in with the user ID and password the
// shop made for it, enrolls students (free), registers them (fee per student)
// and buys their course kits. Client voice notes 2026-12-24 and 2026-12-29.
// ============================================

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { GuruCourses } from '@/components/guru/GuruCourses';
import { GuruDashboard } from '@/components/guru/GuruDashboard';
import { GuruEnrollment } from '@/components/guru/GuruEnrollment';
import { Field } from '@/components/guru/GuruForms';
import { GURU_PANEL, GuruLayout, GuruLogo } from '@/components/guru/GuruLayout';
import { GuruRegistration } from '@/components/guru/GuruRegistration';
import { PanelSkeleton } from '@/components/skeletons';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { BRAND } from '@/config/brand';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProducts } from '@/hooks/useActiveProducts';
import { useCustomerSupport } from '@/hooks/useCustomerSupport';
import { usePageMeta } from '@/hooks/usePageMeta';
import { describeError } from '@/lib/errorMessage';
import { cleanGuruLoginId, guruFees, guruLoginEmail, GURU_LOGIN_RE, isGuruLogin, type GuruFees, type GuruScheme } from '@/lib/guru';
import { validateCoupon } from '@/services/couponService';
import {
  subscribeGuruAcademy,
  subscribeGuruBills,
  subscribeGuruFees,
  subscribeGuruSchemes,
  subscribeGuruStudents,
  syncGuruPortal,
  type GuruAcademy,
  type GuruBill,
  type GuruStudent,
} from '@/services/guruService';

/** The page around the login and the short messages. */
const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col tx-paper">
    <main id="main" tabIndex={-1} className="m-auto w-full max-w-md px-4 py-10 outline-none">
      <Link to="/" aria-label={`${BRAND.name} shop`} className="mx-auto mb-8 block w-fit"><GuruLogo className="h-11" /></Link>
      <div className={GURU_PANEL}>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {children}
      </div>
    </main>
  </div>
);

export default function GuruPortal() {
  usePageMeta({ title: 'Guru Academy login', description: 'For academy teachers: enroll and register your students and buy their course kits.', noindex: true });
  const { user, loading } = useAuth();
  if (loading) return <Card title="Guru Academy"><PanelSkeleton lines={4} label="Loading the Guru Portal" /></Card>;
  if (!user) return <Login />;
  if (!isGuruLogin(user.email)) return <OtherAccount />;
  return <Portal key={user.uid} uid={user.uid} />;
}

function Login() {
  const { login } = useAuth();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = cleanGuruLoginId(loginId);
    if (!GURU_LOGIN_RE.test(id)) return setError('Enter the user ID ICONOIQ gave you.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    setError('');
    try {
      await login(guruLoginEmail(id), password);
    } catch (err) {
      const code = String((err as { code?: string })?.code || '');
      setError(
        code === 'auth/too-many-requests' ? 'Too many tries. Please wait a few minutes and try again.'
          : code === 'auth/network-request-failed' ? 'No connection. Check your internet and try again.'
            : 'The user ID or password is wrong. Ask ICONOIQ if you forgot your password.',
      );
      setBusy(false);
    }
  };

  return (
    <Card title="Guru Academy login">
      <p className="mt-1 text-sm text-muted-foreground">Sign in with the user ID and password ICONOIQ gave your academy.</p>
      <form onSubmit={submit} noValidate className="mt-6 space-y-5">
        <Field label="User ID" value={loginId} onChange={(v) => setLoginId(v.toUpperCase())} autoComplete="username" maxLength={20} inputClassName="uppercase" />
        <div>
          <Field label="Password" value={password} onChange={setPassword} type={show ? 'text' : 'password'} autoComplete="current-password" maxLength={64} />
          <Button type="button" variant="ghost" size="sm" className="mt-1 -ml-2 px-2" aria-pressed={show} onClick={() => setShow((s) => !s)}>
            {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />} {show ? 'Hide password' : 'Show password'}
          </Button>
        </div>
        {error && <Notice tone="danger" compact>{error}</Notice>}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy && <Spinner />} Sign in</Button>
      </form>
      <Support className="mt-5">No login yet? Contact ICONOIQ</Support>
    </Card>
  );
}

/** One line with the shop's live phone number, when it has one. */
function Support({ children, className = '' }: { children: ReactNode; className?: string }) {
  const phone = useCustomerSupport().phone;
  return (
    <p className={`text-sm text-muted-foreground ${className}`}>
      {children}{phone && <>: <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">{phone}</a></>}
    </p>
  );
}

function OtherAccount() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Guru Academy login">
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">You are signed in with a shop account. The Guru Portal has its own login: the user ID ICONOIQ gave your academy.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => { setBusy(true); logout().catch(() => setBusy(false)); }}>{busy && <Spinner />} Use academy login</Button>
        <Button asChild variant="outline"><Link to="/">Go to the shop</Link></Button>
      </div>
    </Card>
  );
}

function Portal({ uid }: { uid: string }) {
  const { logout } = useAuth();
  const kits = useActiveProducts();
  const [academy, setAcademy] = useState<GuruAcademy | null | undefined>(undefined);
  const [students, setStudents] = useState<GuruStudent[] | null>(null);
  const [bills, setBills] = useState<GuruBill[] | null>(null);
  const [schemes, setSchemes] = useState<GuruScheme[]>([]);
  const [fees, setFees] = useState<GuruFees>(guruFees(null));
  const [percent, setPercent] = useState(0);
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState('');
  const known = !!academy;
  const code = academy?.partnerCode ?? '';

  useEffect(() => {
    const fail = (e: Error) => setError(describeError(e));
    const offs = [
      subscribeGuruAcademy(uid, setAcademy, fail),
      subscribeGuruStudents(uid, setStudents, fail),
      subscribeGuruBills(uid, setBills, fail),
      subscribeGuruFees(setFees),
    ];
    return () => offs.forEach((off) => off());
  }, [uid]);

  // Schemes are for academies only, so ask once this account is known to be one.
  useEffect(() => {
    if (!known) return;
    let live = true;
    // A payment whose window was closed before we heard back is finished now.
    syncGuruPortal().then((n) => live && setWaiting(n)).catch(() => undefined);
    const off = subscribeGuruSchemes((rows) => setSchemes(rows.filter((s) => s.active)), () => setSchemes([]));
    return () => {
      live = false;
      off();
    };
  }, [known]);

  useEffect(() => {
    let live = true;
    setPercent(0);
    if (code) validateCoupon(code, 100, [], uid).then((r) => live && setPercent(r.valid ? r.discount ?? 0 : 0)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code, uid]);

  const signOut = () => void logout().catch((e) => setError(describeError(e)));

  if (error) return <Card title="We couldn't load your portal"><p className="mt-2 text-sm text-muted-foreground">{error}</p><Button className="mt-5" onClick={() => window.location.reload()}>Try again</Button></Card>;
  if (academy === undefined || !students || !bills || !kits) return <Card title="Guru Academy"><PanelSkeleton lines={5} label="Loading the Guru Portal" /></Card>;
  if (!academy || !academy.active) {
    return (
      <Card title={academy ? 'Your academy login is switched off' : 'This academy login is closed'}>
        <Support className="mt-2">Please contact ICONOIQ</Support>
        <Button className="mt-5" variant="outline" onClick={signOut}>Sign out</Button>
      </Card>
    );
  }
  return (
    <GuruLayout academy={academy} onSignOut={signOut}>
      <Routes>
        <Route index element={<GuruDashboard academy={academy} students={students} bills={bills} schemes={schemes} percent={percent} waiting={waiting} />} />
        <Route path="enrollment" element={<GuruEnrollment academy={academy} students={students} />} />
        <Route path="registration" element={<GuruRegistration academy={academy} students={students} bills={bills} fees={fees} />} />
        <Route path="courses" element={<GuruCourses key={academy.partnerCode} academy={academy} students={students} bills={bills} schemes={schemes} kits={kits} />} />
        <Route path="*" element={<Navigate to="/guru" replace />} />
      </Routes>
    </GuruLayout>
  );
}
