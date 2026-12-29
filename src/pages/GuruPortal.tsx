// ============================================
// GURU PORTAL (/guru): academy teachers register their students. The admission
// fee is paid at once and only then is the student added; the course kit fee
// is paid later through the normal checkout (client voice note 2026-12-24).
// ============================================

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CircleCheck, Clock, Pencil, Search, UserPlus } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { EditStudentDialog, EMPTY_STUDENT, focusFirstError, ProfileForm, StudentFields, type FormErrors, type StudentForm } from '@/components/guru/GuruForms';
import { PanelSkeleton } from '@/components/skeletons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { useActiveProducts } from '@/hooks/useActiveProducts';
import { usePageMeta } from '@/hooks/usePageMeta';
import { describeError } from '@/lib/errorMessage';
import { formatINR, plural } from '@/lib/format';
import { checkGuruStudent, GURU_ADMISSION_FEE } from '@/lib/guru';
import { cn } from '@/lib/utils';
import { rememberCouponCode, validateCoupon } from '@/services/couponService';
import {
  GuruFormError,
  payGuruAdmission,
  rememberedGuruKits,
  rememberGuruKits,
  subscribeGuruFee,
  subscribeGuruProfile,
  subscribeGuruStudents,
  syncGuruPortal,
  type GuruProfile,
  type GuruStudent,
} from '@/services/guruService';
import type { Product } from '@/services/productService';
import { PaymentCancelledError } from '@/services/razorpayService';

const PANEL = 'rounded-panel border border-foreground/10 tx-sheet p-5 sm:p-6';

const Shell = ({ children }: { children: ReactNode }) => (
  <div className="min-h-dvh tx-paper">
    <Header />
    <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8 pb-28 outline-none lg:py-12">
      {children}
    </main>
    <Footer />
  </div>
);

export default function GuruPortal() {
  usePageMeta({
    title: 'Guru Portal',
    description: 'For academy teachers: register your students, pay the admission fee and the course kit fees in one place.',
  });
  const { user, loading } = useAuth();
  const [fee, setFee] = useState(GURU_ADMISSION_FEE);
  useEffect(() => subscribeGuruFee(setFee), []);

  if (loading) return <Shell><PanelSkeleton lines={5} label="Loading the Guru Portal" /></Shell>;
  if (!user) return <Shell><Welcome fee={fee} /></Shell>;
  return <Shell><Portal key={user.uid} uid={user.uid} fee={fee} /></Shell>;
}

function Welcome({ fee }: { fee: number }) {
  const navigate = useNavigate();
  const location = useLocation();
  const go = (signUp: boolean) => navigate('/login', { state: { from: location, reason: 'guru', signUp } });
  const steps = [
    ['Register the student', 'Name, age, parent phone and email, Guru name and the course kit.'],
    [`Pay the ${formatINR(fee)} admission fee`, 'The student is added as soon as the payment goes through.'],
    ['Pay the course kit fee when you are ready', 'The portal shows which kits are still pending. Pay for one student or many together.'],
  ];
  return (
    <div className="grid items-start gap-10 lg:grid-cols-2 lg:gap-16 lg:py-8">
      <div>
        <h1 className="font-heading text-4xl font-semibold tracking-tight text-foreground [text-wrap:balance] sm:text-5xl">Guru Portal</h1>
        <p className="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
          For academy teachers. Register your students and pay their admission and course kit fees in one place.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => go(false)}>Sign in</Button>
          <Button size="lg" variant="outline" onClick={() => go(true)}>Create account</Button>
        </div>
      </div>
      <ol className={cn(PANEL, 'divide-y divide-foreground/10 py-1 sm:py-2')}>
        {steps.map(([title, text], i) => (
          <li key={title} className="flex gap-4 py-5">
            <span aria-hidden="true" className="font-heading text-2xl font-semibold tabular-nums text-primary">{i + 1}</span>
            <div>
              <h2 className="text-base font-semibold text-foreground">{title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Portal({ uid, fee }: { uid: string; fee: number }) {
  const { user, userProfile } = useAuth();
  const kits = useActiveProducts();
  const [profile, setProfile] = useState<GuruProfile | null | undefined>(undefined);
  const [students, setStudents] = useState<GuruStudent[] | null>(null);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(0);
  const [editing, setEditing] = useState(false);
  const known = !!profile;

  useEffect(() => {
    const fail = (e: Error) => setError(describeError(e));
    const offs = [subscribeGuruProfile(uid, setProfile, fail), subscribeGuruStudents(uid, setStudents, fail)];
    return () => offs.forEach((off) => off());
  }, [uid]);

  // A payment whose window was closed before we heard back is finished now.
  useEffect(() => {
    if (!known) return;
    let live = true;
    syncGuruPortal().then((n) => live && setWaiting(n)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [known]);

  if (error) return <Notice tone="danger" title="We couldn't load your portal">{error}</Notice>;
  if (profile === undefined || students === null || kits === null) return <PanelSkeleton lines={6} label="Loading the Guru Portal" />;

  if (!profile) {
    return (
      <div className="mx-auto max-w-xl">
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-foreground">Guru Portal</h1>
        <p className="mb-6 mt-2 text-sm text-muted-foreground">Tell us about your academy once, then start registering students.</p>
        <div className={PANEL}>
          <ProfileForm
            profile={null}
            start={{ name: userProfile?.username || user?.displayName || '', phone: userProfile?.phone || '' }}
            onSaved={() => toast.success('Your portal is ready')}
          />
        </div>
      </div>
    );
  }

  const pending = students.filter((s) => !s.kitPaid).length;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-heading text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">Guru Portal</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {profile.academy}, {profile.city} · {profile.name}
            {profile.partnerCode && <> · Partner code <span className="font-semibold text-foreground">{profile.partnerCode}</span></>}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit details</Button>
      </div>

      <div className="mt-6 space-y-3">
        {pending > 0 && (
          <Notice
            tone="warning"
            title={`${plural(pending, 'course kit fee')} pending to pay`}
            action={<Button asChild size="sm" variant="outline"><a href="#students">See pending students</a></Button>}
          >
            Pay when you are ready, for one student or many together.
          </Notice>
        )}
        {waiting > 0 && (
          <Notice tone="info" title={`${plural(waiting, 'admission payment')} being confirmed`}>
            The student is added as soon as the bank confirms it. Open this page again in a few minutes.
          </Notice>
        )}
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-8">
        <Registration fee={fee} kits={kits} />
        <Students uid={uid} students={students} kits={kits} partnerCode={profile.partnerCode} />
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Your details</DialogTitle>
            <DialogDescription>The shop sees these next to your students.</DialogDescription>
          </DialogHeader>
          <ProfileForm profile={profile} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); toast.success('Details saved'); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Registration({ fee, kits }: { fee: number; kits: Product[] }) {
  const { user, userProfile } = useAuth();
  const [form, setForm] = useState<StudentForm>(EMPTY_STUDENT);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found = checkGuruStudent({ ...form }).errors;
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      const result = await payGuruAdmission({ ...form }, {
        name: userProfile?.username || user?.displayName || '',
        email: user?.email || '',
        contact: userProfile?.phone || '',
      });
      if (result === 'added') toast.success(`${form.name.trim()} is registered`);
      else toast(`Payment received. ${form.name.trim()} will show here as soon as the bank confirms it.`);
      // The same Guru usually registers several students in a row.
      setForm({ ...EMPTY_STUDENT, guruName: form.guruName, productId: form.productId });
    } catch (err) {
      if (err instanceof PaymentCancelledError) setProblem(`The student is not added yet: the ${formatINR(fee)} admission fee was not paid.`);
      else if (err instanceof GuruFormError) {
        setErrors(err.errors);
        focusFirstError(el);
      } else setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="reg-title" className={PANEL}>
      <h2 id="reg-title" className="font-heading text-xl font-semibold tracking-tight text-foreground">Student registration</h2>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">The student is added after the admission fee is paid.</p>
      <form onSubmit={submit} noValidate>
        <StudentFields form={form} errors={errors} kits={kits} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
        <div className="mt-6 flex items-baseline justify-between border-t border-foreground/10 pt-4 text-sm">
          <span className="text-muted-foreground">Admission fee per student</span>
          <span className="text-lg font-semibold tabular-nums text-foreground">{formatINR(fee)}</span>
        </div>
        {problem && <Notice tone="danger" compact className="mt-4">{problem}</Notice>}
        <Button type="submit" size="lg" className="mt-4 w-full" disabled={busy}>
          {busy ? <Spinner /> : <UserPlus aria-hidden="true" />} Pay {formatINR(fee)} and add student
        </Button>
        <p className="mt-3 text-center text-xs text-muted-foreground">The course kit fee is separate. You pay it later.</p>
      </form>
    </section>
  );
}

type Filter = 'all' | 'pending' | 'paid';

function Students({ uid, students, kits, partnerCode }: { uid: string; students: GuruStudent[]; kits: Product[]; partnerCode: string }) {
  const navigate = useNavigate();
  const { items, addToCart, updateQuantity, removeFromCart } = useCart();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<GuruStudent | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const byId = useMemo(() => new Map(kits.map((k) => [k.id!, k])), [kits]);

  useEffect(() => {
    let live = true;
    setPercent(null);
    if (partnerCode) {
      validateCoupon(partnerCode, 100, [], uid)
        .then((r) => live && setPercent(r.valid ? r.discount ?? 0 : 0))
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [partnerCode, uid]);

  const pending = students.filter((s) => !s.kitPaid);
  const inStock = (s: GuruStudent) => (byId.get(s.productId)?.inventory?.stock ?? 0) > 0;
  const payable = pending.filter(inStock);
  const chosen = payable.filter((s) => picked.has(s.id));
  const q = search.trim().toLowerCase();
  const shown = students.filter(
    (s) => (filter === 'all' || (filter === 'paid') === s.kitPaid) && (!q || `${s.name} ${s.guruName} ${s.parentPhone} ${s.productName}`.toLowerCase().includes(q)),
  );
  const total = chosen.reduce((t, s) => t + (byId.get(s.productId)?.price ?? 0), 0);
  const off = percent ? Math.round((total * percent) / 100) : 0;
  const allPicked = payable.length > 0 && chosen.length === payable.length;

  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const starting = useRef(false);
  const pay = () => {
    if (starting.current) return;
    const count = new Map<string, number>();
    for (const s of chosen) count.set(s.productId, (count.get(s.productId) ?? 0) + 1);
    // One kit per chosen student, also when an earlier attempt left kits in the bag.
    for (const [id, quantity] of count) {
      const p = byId.get(id)!;
      const ok = items.some((i) => i.id === id)
        ? updateQuantity(id, quantity)
        : addToCart({ id, name: p.name, price: p.price, image: p.media?.thumbnail || p.media?.images?.[0] || '', category: p.category || 'Products', stock: p.inventory?.stock }, quantity);
      if (!ok) return;
    }
    starting.current = true;
    for (const id of rememberedGuruKits(uid)?.products ?? []) {
      if (!count.has(id) && items.some((i) => i.id === id)) void removeFromCart(id);
    }
    rememberGuruKits({ uid, ids: chosen.map((s) => s.id), products: [...count.keys()] });
    if (partnerCode) rememberCouponCode(partnerCode);
    navigate('/checkout', { state: { from: 'guru' } });
  };

  const tabs: Array<[Filter, string, number]> = [
    ['all', 'All', students.length],
    ['pending', 'Kit fee pending', pending.length],
    ['paid', 'Kit fee paid', students.length - pending.length],
  ];

  return (
    <section id="students" aria-labelledby="stu-title" className={cn(PANEL, 'scroll-mt-28')}>
      <h2 id="stu-title" className="font-heading text-xl font-semibold tracking-tight text-foreground">My students</h2>
      {students.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">No students yet. Fill in the registration form and pay the admission fee; the student then shows here.</p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Show students">
            {tabs.map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className="min-h-10 rounded-full border border-foreground/15 px-4 text-sm font-medium text-foreground transition-colors duration-hover hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              >
                {label} <span className="tabular-nums">({n})</span>
              </button>
            ))}
          </div>
          {students.length > 8 && (
            <div className="relative mt-3">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search students" placeholder="Search name, phone or course" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
          )}
          {payable.length > 1 && filter !== 'paid' && (
            <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-foreground">
              <Checkbox checked={allPicked} onCheckedChange={() => setPicked(allPicked ? new Set() : new Set(payable.map((s) => s.id)))} />
              Select all kits you can pay now ({payable.length})
            </label>
          )}
          <ul className="mt-2 divide-y divide-foreground/10 border-t border-foreground/10">
            {shown.map((s) => (
              <li key={s.id} className="flex gap-3 py-4">
                <div className="w-5 shrink-0 pt-0.5">
                  {!s.kitPaid && inStock(s) && (
                    <Checkbox checked={picked.has(s.id)} onCheckedChange={() => toggle(s.id)} aria-label={`Select ${s.name} for the course kit fee`} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-base font-semibold text-foreground">{s.name} <span className="text-sm font-normal text-muted-foreground">· {s.age} yrs</span></p>
                      <p className="mt-0.5 text-sm text-foreground">{s.productName}</p>
                      <p className="mt-1 break-words text-xs text-muted-foreground">Guru: {s.guruName}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">Parent: <span className="tabular-nums">{s.parentPhone}</span> · <span className="inline-block max-w-full">{s.parentEmail}</span></p>
                    </div>
                    <IconButton size="sm" label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil /></IconButton>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-3">
                    <div>
                      <dt className="mb-1 text-xs text-muted-foreground">Admission fee</dt>
                      <dd><StatusBadge tone="success" icon={CircleCheck} label={`Paid ${formatINR(s.admissionFee)}`} /></dd>
                    </div>
                    <div>
                      <dt className="mb-1 text-xs text-muted-foreground">Course kit fee</dt>
                      <dd>
                        {s.kitPaid ? (
                          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <StatusBadge tone="success" icon={CircleCheck} label="Paid" />
                            {s.kitOrderId && <Link to={`/account/orders/${s.kitOrderId}`} className="text-xs font-medium text-primary underline-offset-4 hover:underline">See order</Link>}
                          </span>
                        ) : (
                          <StatusBadge tone="warning" icon={Clock} label="Pending" />
                        )}
                        {!s.kitPaid && !byId.has(s.productId) && <p className="mt-1 text-xs text-muted-foreground">This kit is not in the shop now. Edit the student to choose another.</p>}
                        {!s.kitPaid && byId.has(s.productId) && !inStock(s) && <p className="mt-1 text-xs text-muted-foreground">Out of stock now. You can pay when it is back.</p>}
                      </dd>
                    </div>
                  </dl>
                </div>
              </li>
            ))}
            {shown.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground">No students match.</li>}
          </ul>
          {chosen.length > 0 && (
            <div className="tx-sheet sticky bottom-0 z-sticky -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 rounded-b-panel border-t border-foreground/15 px-5 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {plural(chosen.length, 'kit')}
                <span className="block text-lg font-semibold tabular-nums text-foreground">
                  {formatINR(total - off)}{off > 0 && <s className="ml-2 text-sm font-normal text-muted-foreground">{formatINR(total)}</s>}
                </span>
                {off > 0 && <span className="text-xs">{percent}% off with {partnerCode}. Delivery is added at checkout.</span>}
                {off === 0 && <span className="text-xs">Delivery is added at checkout.</span>}
              </p>
              <Button onClick={pay} className="w-full sm:w-auto">Pay course kit fee</Button>
            </div>
          )}
        </>
      )}
      {edit && <EditStudentDialog student={edit} kits={kits} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast.success('Student saved'); }} />}
    </section>
  );
}
