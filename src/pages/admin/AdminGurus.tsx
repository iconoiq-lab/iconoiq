// ============================================
// ADMIN > GURU ACADEMIES: the academies' logins, their students, purchases and
// bills, the schemes, and the registration fee, tax and margin. Payments and
// logins are recorded by the server (api/notify-order.ts, action 'guru').
// ============================================

import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BookOpen, Clock, Gift, IndianRupee, Pencil, Receipt, Settings, Trash2, Users } from 'lucide-react';
import { Academies, type AcademyTotals, type CodeInfo } from '@/components/admin/gurus/Academies';
import { Purchases, Schemes } from '@/components/admin/gurus/PurchasesAndSchemes';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StatCard } from '@/components/admin/StatCard';
import { EmptyState } from '@/components/EmptyState';
import { StageBadge } from '@/components/guru/GuruEnrollment';
import { EditStudentDialog, Field, focusFirstError, matches, SearchBox, type FormErrors } from '@/components/guru/GuruForms';
import { TableSkeleton } from '@/components/skeletons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, formatNumber, plural } from '@/lib/format';
import type { GuruScheme } from '@/lib/guru';
import {
  GURU_MARGIN,
  removeGuruStudent,
  saveGuruFeeSettings,
  saveGuruMargin,
  subscribeGuruAcademies,
  subscribeGuruBills,
  subscribeGuruFeeSettings,
  subscribeGuruMargin,
  subscribeGuruSchemes,
  subscribeGuruSplits,
  subscribeGuruStudents,
  type GuruAcademy,
  type GuruBill,
  type GuruFeeSettings,
  type GuruSplit,
  type GuruStudent,
} from '@/services/guruService';
import { loadPartnerSettings, subscribePartners, type PartnerRecord } from '@/services/partnerService';
import { partnerRate, partnerDiscountPercent, type PartnerSettings } from '@/lib/partner';

type Tab = 'academies' | 'students' | 'purchases' | 'schemes' | 'settings';
const TABS: Array<[Tab, string, typeof Users]> = [
  ['academies', 'Academies', BookOpen],
  ['students', 'Students', Users],
  ['purchases', 'Purchases', Receipt],
  ['schemes', 'Schemes', Gift],
  ['settings', 'Settings', Settings],
];

export default function AdminGurus() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(([id]) => id === params.get('tab'))?.[0] ?? 'academies';
  const guru = params.get('guru') || 'all';
  const [academies, setAcademies] = useState<GuruAcademy[] | null>(null);
  const [students, setStudents] = useState<GuruStudent[] | null>(null);
  const [bills, setBills] = useState<GuruBill[] | null>(null);
  const [splits, setSplits] = useState<Map<string, GuruSplit>>(new Map());
  const [schemes, setSchemes] = useState<GuruScheme[] | null>(null);
  const [partners, setPartners] = useState<PartnerRecord[]>([]);
  const [partnerSettings, setPartnerSettings] = useState<PartnerSettings | null>(null);
  const [margin, setMargin] = useState(GURU_MARGIN);
  const [error, setError] = useState('');

  useEffect(() => {
    const fail = (e: Error) => setError(describeError(e));
    loadPartnerSettings().then(setPartnerSettings).catch(fail);
    const offs = [
      subscribeGuruAcademies(setAcademies, fail),
      subscribeGuruStudents(null, setStudents, fail),
      subscribeGuruBills(null, setBills, fail),
      subscribeGuruSplits(setSplits, fail),
      subscribeGuruSchemes(setSchemes, fail),
      subscribePartners(setPartners, fail),
      subscribeGuruMargin(setMargin, fail),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const go = (next: { tab?: Tab; guru?: string }) => {
    const p: Record<string, string> = {};
    if (next.tab && next.tab !== 'academies') p.tab = next.tab;
    if (next.guru && next.guru !== 'all') p.guru = next.guru;
    setParams(p, { replace: true });
  };

  const codes = useMemo<CodeInfo[]>(
    () =>
      partnerSettings
        ? partners
            .filter((p) => p.status === 'approved' && p.code)
            .map((p) => ({
              code: p.code,
              name: p.name,
              guruPercent: p.customerPercent || partnerDiscountPercent(false, 'silver', partnerSettings),
              partnerPercent: p.commissionPercent || partnerRate(p.tierOverride ?? p.tier, partnerSettings),
            }))
            .sort((a, b) => a.code.localeCompare(b.code))
        : [],
    [partners, partnerSettings],
  );
  const totals = useMemo(() => {
    const map = new Map<string, AcademyTotals>();
    const of = (uid: string) => {
      if (!map.has(uid)) map.set(uid, { enrolled: 0, registered: 0, fees: 0, kits: 0, purchased: 0 });
      return map.get(uid)!;
    };
    for (const s of students ?? []) {
      of(s.uid).enrolled++;
      if (s.registered) of(s.uid).registered++;
    }
    for (const b of bills ?? []) {
      if (b.cancelled) continue;
      if (b.type === 'registration') of(b.uid).fees += b.total;
      else {
        of(b.uid).kits += b.paidKits + b.freeKits;
        of(b.uid).purchased += b.total;
      }
    }
    return map;
  }, [students, bills]);

  const paid = (type: GuruBill['type']) => (bills ?? []).reduce((t, b) => t + (b.type === type && !b.cancelled ? b.total : 0), 0);
  const ready = academies && students && bills && schemes && partnerSettings;

  return (
    <div>
      <AdminPageHeader title="Guru academies" description="Make the academy logins, and see their students, purchases and schemes." />
      {error && <Notice tone="danger" title="Couldn't load this page" className="mb-6">{error}</Notice>}
      {!ready ? (
        !error && <TableSkeleton />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Registered students" value={formatNumber(students.filter((s) => s.registered).length)} subtitle={`${formatNumber(students.length)} enrolled in all`} icon={Users} />
            <StatCard label="Course purchase pending" value={formatNumber(students.filter((s) => s.registered && !s.courses.length).length)} icon={Clock} />
            <StatCard label="Registration fees" value={formatINR(paid('registration'))} icon={IndianRupee} />
            <StatCard label="Course purchases" value={formatINR(paid('course'))} icon={BookOpen} />
          </div>
          <Tabs value={tab} onValueChange={(v) => go({ tab: v as Tab })}>
            <TabsList className="mb-6 w-full justify-start overflow-x-auto sm:w-auto">
              {TABS.map(([id, label, Icon]) => (
                <TabsTrigger key={id} value={id} className="flex-1 gap-1.5 px-1.5 text-xs sm:flex-none sm:px-3 sm:text-sm"><Icon className="hidden size-4 sm:block" aria-hidden="true" /> {label}</TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="academies" className="mt-0"><Academies academies={academies} codes={codes} margin={margin} totals={totals} onStudents={(uid) => go({ tab: 'students', guru: uid })} /></TabsContent>
            <TabsContent value="students" className="mt-0"><StudentList students={students} academies={academies} guru={guru} onGuru={(g) => go({ tab: 'students', guru: g })} /></TabsContent>
            <TabsContent value="purchases" className="mt-0"><Purchases bills={bills} splits={splits} /></TabsContent>
            <TabsContent value="schemes" className="mt-0"><Schemes schemes={schemes} /></TabsContent>
            <TabsContent value="settings" className="mt-0"><SettingsForm margin={margin} /></TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

type Stage = 'all' | 'enrolled' | 'pending' | 'course';
const stageOf = (s: GuruStudent): Stage => (!s.registered ? 'enrolled' : s.courses.length ? 'course' : 'pending');

function StudentList({ students, academies, guru, onGuru }: { students: GuruStudent[]; academies: GuruAcademy[]; guru: string; onGuru: (uid: string) => void }) {
  const [stage, setStage] = useState<Stage>('all');
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<GuruStudent | null>(null);
  const [remove, setRemove] = useState<GuruStudent | null>(null);
  const [busy, setBusy] = useState(false);
  const byUid = useMemo(() => new Map(academies.map((a) => [a.uid, a])), [academies]);
  if (students.length === 0) return <EmptyState icon={Users} as="h2" title="No students yet" description="Students show here as soon as an academy enrolls them." />;
  const rows = students.filter((s) => {
    const a = byUid.get(s.uid);
    return (guru === 'all' || s.uid === guru) && (stage === 'all' || stageOf(s) === stage) && matches(search, s.name, s.studentNo, s.parentName, s.phone, s.email, a?.academy ?? '', a?.name ?? '', ...s.courses.map((c) => c.name));
  });

  const confirmRemove = async () => {
    if (!remove) return;
    setBusy(true);
    try {
      await removeGuruStudent(remove.id);
      toast.success(`${remove.name} removed`);
      setRemove(null);
    } catch (e) {
      toast.error(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem_13rem]">
        <SearchBox value={search} onChange={setSearch} placeholder="Search student, ID, parent or course" />
        <Select value={byUid.has(guru) ? guru : 'all'} onValueChange={onGuru}>
          <SelectTrigger aria-label="Academy"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All academies</SelectItem>
            {academies.map((a) => <SelectItem key={a.uid} value={a.uid}>{a.academy}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={stage} onValueChange={(v) => setStage(v as Stage)}>
          <SelectTrigger aria-label="Stage"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stages</SelectItem>
            <SelectItem value="enrolled">Enrolled only</SelectItem>
            <SelectItem value="pending">Course pending</SelectItem>
            <SelectItem value="course">Course purchased</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">{plural(rows.length, 'student')}</p>
      <ul className="divide-y divide-border rounded-card border border-border bg-card">
        {rows.map((s) => {
          const a = byUid.get(s.uid);
          return (
            <li key={s.id} className="flex items-start gap-3 p-4 sm:px-6">
              <div className="grid min-w-0 flex-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <p className="break-words text-base font-semibold text-foreground">{s.name} <span className="text-sm font-normal text-muted-foreground">· {s.age} yrs</span></p>
                  <p className="text-xs tabular-nums text-muted-foreground">{s.studentNo} · {formatDate(new Date(s.createdAtMs))}</p>
                </div>
                <p className="text-foreground [overflow-wrap:anywhere]">Parent: {s.parentName}<span className="block tabular-nums text-muted-foreground">{s.phone}</span><span className="block text-muted-foreground">{s.email}</span></p>
                <p className="break-words text-foreground">{a?.academy}<span className="block text-muted-foreground">Guru: {a?.name}</span></p>
                <div>
                  <StageBadge registered={s.registered} />
                  {s.registered && <p className="mt-1 break-words text-muted-foreground">{s.courses.length ? s.courses.map((c) => `${c.name}${c.free ? ' (free)' : ''}`).join(', ') : 'Course purchase pending'}</p>}
                </div>
              </div>
              <div className="flex shrink-0 justify-end sm:w-20">
                <IconButton size="sm" label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil /></IconButton>
                {!s.courses.length && <IconButton size="sm" label={`Remove ${s.name}`} onClick={() => setRemove(s)}><Trash2 /></IconButton>}
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No students match these filters.</p>}
      {edit && <EditStudentDialog student={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast.success('Student saved'); }} />}
      <AlertDialog open={!!remove} onOpenChange={(o) => !o && !busy && setRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {remove?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The student leaves the lists here and in the academy's portal.{remove?.registered && ' The registration fee is not refunded by this: refund it in Razorpay if you need to.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void confirmRemove(); }}>{busy && <Spinner />} Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SettingsForm({ margin }: { margin: number }) {
  const taxId = useId();
  const [saved, setSaved] = useState<GuruFeeSettings | null>(null);
  const [f, setF] = useState({ fee: '', taxOn: false, tax: '', margin: String(margin) });
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(
    () => subscribeGuruFeeSettings((s) => { setSaved(s); setF((x) => ({ ...x, fee: String(s.admissionFee), taxOn: s.taxOn, tax: s.taxPercent ? String(s.taxPercent) : '' })); }, (e) => setProblem(describeError(e))),
    [],
  );
  useEffect(() => setF((x) => ({ ...x, margin: String(margin) })), [margin]);
  const decimal = (v: string) => v.replace(/[^\d.]/g, '').slice(0, 5);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const fee = Number(f.fee);
    const tax = Number(f.tax) || 0;
    const share = Number(f.margin);
    const found: FormErrors = {};
    if (!Number.isInteger(fee) || fee < 1 || fee > 10000) found.fee = 'Enter a whole amount from 1 to 10,000.';
    if (f.taxOn && !(tax > 0 && tax <= 90)) found.tax = 'Enter the tax percentage.';
    if (!(share > 0 && share <= 95)) found.margin = 'Enter the margin, above 0 and up to 95.';
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      await Promise.all([saveGuruFeeSettings({ admissionFee: fee, taxOn: f.taxOn, taxPercent: tax }), saveGuruMargin(share)]);
      toast.success('Settings saved');
    } catch (err) {
      setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  if (!saved) return problem ? <Notice tone="danger">{problem}</Notice> : <TableSkeleton />;
  return (
    <form onSubmit={submit} noValidate className="max-w-xl space-y-6 rounded-card border border-border bg-card p-4 shadow-sm sm:p-6">
      <Field label="Registration fee per student (₹)" value={f.fee} onChange={(v) => setF({ ...f, fee: v.replace(/\D/g, '').slice(0, 5) })} error={errors.fee} inputMode="numeric" hint="Used for new registrations." />
      <div className="border-t border-border pt-5">
        <div className="flex items-center justify-between gap-4">
          <div><Label htmlFor={taxId}>Add tax to the registration fee</Label><p className="mt-0.5 text-xs text-muted-foreground">When it is off, the Guru pays only the fee.</p></div>
          <Switch id={taxId} checked={f.taxOn} onCheckedChange={(taxOn) => setF({ ...f, taxOn })} />
        </div>
        {f.taxOn && <Field className="mt-4" label="Tax %" value={f.tax} onChange={(v) => setF({ ...f, tax: decimal(v) })} error={errors.tax} inputMode="decimal" />}
      </div>
      <div className="border-t border-border pt-5">
        <Field label="Overall margin per course %" value={f.margin} onChange={(v) => setF({ ...f, margin: decimal(v) })} error={errors.margin} inputMode="decimal" hint="For your own check: Guru + commission partner together should not be more than this. Gurus and partners never see it." />
      </div>
      {problem && <Notice tone="danger" compact>{problem}</Notice>}
      <Button type="submit" disabled={busy}>{busy && <Spinner />} Save</Button>
    </form>
  );
}
