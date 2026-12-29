// ============================================
// ADMIN > GURUS & STUDENTS: every student the academy teachers registered, how
// much each teacher has purchased, and the admission fee. Payments are recorded
// by the server (api/notify-order.ts, action 'guru').
// ============================================

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BookOpen, CircleCheck, Clock, IndianRupee, Pencil, Search, Settings, Trash2, Users } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StatCard } from '@/components/admin/StatCard';
import { EmptyState } from '@/components/EmptyState';
import { EditStudentDialog, Field } from '@/components/guru/GuruForms';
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
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useActiveProducts } from '@/hooks/useActiveProducts';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, formatNumber, plural } from '@/lib/format';
import { guruPurchases } from '@/lib/guruTotals';
import { removeGuruStudent, saveGuruFee, subscribeGuruFee, subscribeGurus, subscribeGuruStudents, type GuruProfile, type GuruStudent } from '@/services/guruService';
import { subscribeToAllOrders, type Order } from '@/services/orderService';

type Tab = 'students' | 'gurus' | 'fee';
const TABS: Tab[] = ['students', 'gurus', 'fee'];

export default function AdminGurus() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && TABS.includes(asked) ? asked : 'students';
  const guru = params.get('guru') || 'all';
  const [gurus, setGurus] = useState<GuruProfile[] | null>(null);
  const [students, setStudents] = useState<GuruStudent[] | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const fail = (e: Error) => setError(describeError(e));
    const offs = [subscribeGurus(setGurus, fail), subscribeGuruStudents(null, setStudents, fail), subscribeToAllOrders(setOrders, fail)];
    return () => offs.forEach((off) => off());
  }, []);

  const go = (next: { tab?: Tab; guru?: string }) => {
    const p: Record<string, string> = {};
    if (next.tab && next.tab !== 'students') p.tab = next.tab;
    if (next.guru && next.guru !== 'all') p.guru = next.guru;
    setParams(p, { replace: true });
  };
  const bought = useMemo(() => guruPurchases(orders ?? []), [orders]);
  const ready = gurus && students && orders;

  return (
    <div>
      <AdminPageHeader title="Gurus & students" description="Students registered by academy teachers in the Guru Portal, and what each teacher has purchased." />
      {error && <Notice tone="danger" title="Couldn't load this page" className="mb-6">{error}</Notice>}
      {ready && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Students" value={formatNumber(students.length)} icon={Users} />
          <StatCard label="Admission fees" value={formatINR(students.reduce((t, s) => t + s.admissionFee, 0))} icon={IndianRupee} />
          <StatCard label="Course kits pending" value={formatNumber(students.filter((s) => !s.kitPaid).length)} icon={Clock} />
          <StatCard label="Purchased by gurus" value={formatINR(gurus.reduce((t, g) => t + (bought.get(g.uid)?.total ?? 0), 0))} icon={BookOpen} />
        </div>
      )}
      <Tabs value={tab} onValueChange={(v) => go({ tab: v as Tab })}>
        <TabsList className="mb-6 w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="students" className="gap-1.5"><Users className="size-4" aria-hidden="true" /> Students</TabsTrigger>
          <TabsTrigger value="gurus" className="gap-1.5"><BookOpen className="size-4" aria-hidden="true" /> Gurus</TabsTrigger>
          <TabsTrigger value="fee" className="gap-1.5"><Settings className="size-4" aria-hidden="true" /> Admission fee</TabsTrigger>
        </TabsList>
        <TabsContent value="students" className="mt-0">
          {ready ? <StudentList students={students} gurus={gurus} guru={guru} onGuru={(g) => go({ guru: g })} /> : !error && <TableSkeleton />}
        </TabsContent>
        <TabsContent value="gurus" className="mt-0">
          {ready ? <GuruList gurus={gurus} students={students} bought={bought} onOpen={(g) => go({ guru: g })} /> : !error && <TableSkeleton />}
        </TabsContent>
        <TabsContent value="fee" className="mt-0"><FeeForm /></TabsContent>
      </Tabs>
    </div>
  );
}

const KitBadge = ({ paid }: { paid: boolean }) =>
  paid ? <StatusBadge tone="success" icon={CircleCheck} label="Paid" /> : <StatusBadge tone="warning" icon={Clock} label="Pending" />;

function StudentList({ students, gurus, guru, onGuru }: { students: GuruStudent[]; gurus: GuruProfile[]; guru: string; onGuru: (uid: string) => void }) {
  const kits = useActiveProducts() ?? [];
  const [kit, setKit] = useState<'all' | 'pending' | 'paid'>('all');
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<GuruStudent | null>(null);
  const [remove, setRemove] = useState<GuruStudent | null>(null);
  const [busy, setBusy] = useState(false);
  const teacher = useMemo(() => new Map(gurus.map((g) => [g.uid, g])), [gurus]);

  if (students.length === 0) {
    return <EmptyState icon={Users} as="h2" title="No students yet" description="A student shows up here as soon as a teacher pays the admission fee in the Guru Portal." />;
  }
  const q = search.trim().toLowerCase();
  const rows = students.filter((s) => {
    const g = teacher.get(s.uid);
    return (
      (guru === 'all' || s.uid === guru) &&
      (kit === 'all' || (kit === 'paid') === s.kitPaid) &&
      (!q || `${s.name} ${s.guruName} ${s.parentPhone} ${s.parentEmail} ${s.productName} ${g?.name ?? ''} ${g?.academy ?? ''}`.toLowerCase().includes(q))
    );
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
  const actions = (s: GuruStudent) => (
    <div className="flex justify-end gap-1">
      <IconButton size="sm" label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil /></IconButton>
      {!s.kitPaid && <IconButton size="sm" label={`Remove ${s.name}`} onClick={() => setRemove(s)}><Trash2 /></IconButton>}
    </div>
  );

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem_12rem]">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search students" placeholder="Search student, parent phone, course" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
        <Select value={guru} onValueChange={onGuru}>
          <SelectTrigger aria-label="Teacher"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All teachers</SelectItem>
            {gurus.map((g) => <SelectItem key={g.uid} value={g.uid}>{g.name} · {g.academy}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={kit} onValueChange={(v) => setKit(v as typeof kit)}>
          <SelectTrigger aria-label="Course kit fee"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Kit fee: all</SelectItem>
            <SelectItem value="pending">Kit fee pending</SelectItem>
            <SelectItem value="paid">Kit fee paid</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">{plural(rows.length, 'student')}</p>

      {/* Phones and tablets: one card per student. */}
      <ul className="grid gap-3 sm:grid-cols-2 xl:hidden">
        {rows.map((s) => {
          const g = teacher.get(s.uid);
          return (
            <li key={s.id} className="rounded-card border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-foreground">{s.name} <span className="text-sm font-normal text-muted-foreground">· {s.age} yrs</span></p>
                  <p className="text-sm text-foreground">{s.productName}</p>
                </div>
                {actions(s)}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-muted-foreground">Parent</dt><dd className="break-words text-foreground">{s.parentPhone}<span className="block break-all text-xs text-muted-foreground">{s.parentEmail}</span></dd></div>
                <div><dt className="text-xs text-muted-foreground">Guru</dt><dd className="break-words text-foreground">{s.guruName}<span className="block text-xs text-muted-foreground">{g?.academy}</span></dd></div>
                <div><dt className="mb-1 text-xs text-muted-foreground">Admission fee</dt><dd><StatusBadge tone="success" icon={CircleCheck} label={`Paid ${formatINR(s.admissionFee)}`} /></dd></div>
                <div><dt className="mb-1 text-xs text-muted-foreground">Course kit fee</dt><dd><KitBadge paid={s.kitPaid} /></dd></div>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Registered {formatDate(new Date(s.createdAtMs))}</p>
            </li>
          );
        })}
      </ul>

      <div className="hidden overflow-x-auto rounded-card border border-border bg-card xl:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Student</TableHead>
              <TableHead>Parent</TableHead>
              <TableHead>Guru</TableHead>
              <TableHead>Course kit</TableHead>
              <TableHead>Admission fee</TableHead>
              <TableHead>Course kit fee</TableHead>
              <TableHead>Registered</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s) => {
              const g = teacher.get(s.uid);
              return (
                <TableRow key={s.id}>
                  <TableCell className="font-medium text-foreground">{s.name}<span className="block text-xs font-normal text-muted-foreground">{s.age} yrs</span></TableCell>
                  <TableCell className="tabular-nums">{s.parentPhone}<span className="block text-xs text-muted-foreground">{s.parentEmail}</span></TableCell>
                  <TableCell>{s.guruName}<span className="block text-xs text-muted-foreground">{g ? `${g.academy} · ${g.name}` : ''}</span></TableCell>
                  <TableCell className="max-w-56">{s.productName}</TableCell>
                  <TableCell><StatusBadge tone="success" icon={CircleCheck} label={`Paid ${formatINR(s.admissionFee)}`} /></TableCell>
                  <TableCell><KitBadge paid={s.kitPaid} /></TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDate(new Date(s.createdAtMs))}</TableCell>
                  <TableCell>{actions(s)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No students match these filters.</p>}

      {edit && <EditStudentDialog student={edit} kits={kits} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast.success('Student saved'); }} />}
      <AlertDialog open={!!remove} onOpenChange={(o) => !o && !busy && setRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {remove?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The student leaves the lists here and in the teacher's portal. The admission fee is not refunded by this: refund it in Razorpay if you need to.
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

function GuruList({ gurus, students, bought, onOpen }: { gurus: GuruProfile[]; students: GuruStudent[]; bought: Map<string, { orders: number; total: number }>; onOpen: (uid: string) => void }) {
  if (gurus.length === 0) {
    return <EmptyState icon={BookOpen} as="h2" title="No gurus yet" description="Teachers sign up themselves on the Guru Portal page (/guru)." />;
  }
  const rows = gurus
    .map((g) => {
      const mine = students.filter((s) => s.uid === g.uid);
      return { g, count: mine.length, fees: mine.reduce((t, s) => t + s.admissionFee, 0), pending: mine.filter((s) => !s.kitPaid).length, ...(bought.get(g.uid) ?? { orders: 0, total: 0 }) };
    })
    .sort((a, b) => b.total - a.total || b.count - a.count);
  return (
    <ul className="divide-y divide-border rounded-card border border-border bg-card">
      {rows.map(({ g, count, fees, pending, orders, total }) => (
        <li key={g.uid} className="flex flex-wrap items-center gap-x-8 gap-y-3 p-4 sm:px-6">
          <div className="min-w-0 flex-1 basis-56">
            <p className="break-words font-semibold text-foreground">{g.name}</p>
            <p className="break-words text-sm text-muted-foreground">{g.academy}, {g.city}</p>
            <p className="text-sm tabular-nums text-muted-foreground">{g.phone}{g.partnerCode && <> · Code <span className="font-medium text-foreground">{g.partnerCode}</span></>}</p>
          </div>
          <dl className="grid w-full grid-cols-2 gap-x-6 gap-y-3 text-sm tabular-nums sm:w-auto sm:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">Students</dt><dd className="font-medium text-foreground">{count}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Admission fees</dt><dd className="font-medium text-foreground">{formatINR(fees)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Kits pending</dt><dd className="font-medium text-foreground">{pending}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Purchased</dt><dd className="font-semibold text-foreground">{formatINR(total)}<span className="block text-xs font-normal text-muted-foreground">{plural(orders, 'order')}</span></dd></div>
          </dl>
          <Button size="sm" variant="outline" onClick={() => onOpen(g.uid)} disabled={count === 0} aria-label={`Students of ${g.name}`}>Students</Button>
        </li>
      ))}
    </ul>
  );
}

function FeeForm() {
  const [saved, setSaved] = useState<number | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribeGuruFee((f) => { setSaved(f); setValue(String(f)); }), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 10000) return setError('Enter a whole amount from 1 to 10,000.');
    setError('');
    setBusy(true);
    try {
      await saveGuruFee(n);
      toast.success('Admission fee saved');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  if (saved === null) return <TableSkeleton />;
  return (
    <form onSubmit={submit} noValidate className="max-w-md rounded-card border border-border bg-card p-4 shadow-sm sm:p-6">
      <Field label="Admission fee per student (₹)" value={value} onChange={(v) => setValue(v.replace(/\D/g, '').slice(0, 5))} error={error} inputMode="numeric" hint="Used for new registrations. Students already registered keep what they paid." />
      <Button type="submit" className="mt-4" disabled={busy || value === String(saved)}>{busy && <Spinner />} Save</Button>
    </form>
  );
}
