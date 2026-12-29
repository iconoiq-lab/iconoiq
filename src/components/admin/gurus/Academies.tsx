// ============================================
// ADMIN > GURU ACADEMIES, first tab: the logins the shop makes for each
// academy, who shares the margin, and switching an academy off.
// ============================================

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { BookOpen, CircleCheck, CircleX, Copy, KeyRound, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState } from '@/components/EmptyState';
import { Field, focusFirstError, matches, SearchBox, type FormErrors } from '@/components/guru/GuruForms';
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/errorMessage';
import { formatINR, formatNumber } from '@/lib/format';
import { checkGuruAcademy, cleanGuruLoginId, GURU_LOGIN_RE } from '@/lib/guru';
import {
  createGuruAcademy,
  deleteGuruAcademy,
  editGuruAcademy,
  GuruFormError,
  setGuruActive,
  setGuruPassword,
  type GuruAcademy,
} from '@/services/guruService';

/** An active commission partner: the code is the academy's discount code. */
export interface CodeInfo {
  code: string;
  name: string;
  /** What the Guru gets off every kit. */
  guruPercent: number;
  /** What the partner earns. */
  partnerPercent: number;
}

export interface AcademyTotals {
  enrolled: number;
  registered: number;
  fees: number;
  kits: number;
  purchased: number;
}

const makePassword = () => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(10);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => abc[n % abc.length]).join('');
};

/** The next free user ID in the GURU001 series. */
const nextLoginId = (academies: GuruAcademy[]) => {
  const last = Math.max(0, ...academies.map((a) => Number(/^GURU(\d+)$/.exec(a.loginId)?.[1] ?? 0)));
  return `GURU${String(last + 1).padStart(3, '0')}`;
};

const loginMessage = (a: { academy: string; loginId: string }, password: string) =>
  `${a.academy}\nGuru Academy login: ${window.location.origin}/guru\nUser ID: ${a.loginId}\nPassword: ${password}`;

/** Who gets how much of the margin of one course, in percent. */
function MarginSplit({ academy: a, info, margin }: { academy: GuruAcademy; info?: CodeInfo; margin: number }) {
  if (!a.partnerCode) return <p className="text-sm text-muted-foreground">No partner code yet: this academy pays the full price.</p>;
  if (!info) return <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" /> Code {a.partnerCode} is not active. Choose another one.</p>;
  const shared = info.guruPercent + info.partnerPercent;
  const left = Math.round((margin - shared) * 100) / 100;
  const incentive = a.incentiveOn ? a.incentivePercent : 0;
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
      <div>
        <dt className="text-xs text-muted-foreground">Guru (code {a.partnerCode})</dt>
        <dd className="font-semibold tabular-nums text-foreground">{info.guruPercent}%</dd>
        {incentive > 0 && <dd className="text-xs text-muted-foreground">keeps {Math.round((info.guruPercent - incentive) * 100) / 100}%, gives {incentive}% to {a.incentiveFor || 'junior teachers'}</dd>}
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Commission partner</dt>
        <dd className="font-semibold tabular-nums text-foreground">{info.partnerPercent}% <span className="font-normal text-muted-foreground">{info.name}</span></dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Margin shared</dt>
        <dd className={`font-semibold tabular-nums ${left < 0 ? 'text-destructive' : 'text-foreground'}`}>{shared}% of {margin}%{left < 0 && ` (${-left}% too much)`}{left > 0 && <span className="font-normal text-muted-foreground"> ({left}% not shared)</span>}</dd>
      </div>
    </dl>
  );
}

export function Academies({ academies, codes, margin, totals, onStudents }: { academies: GuruAcademy[]; codes: CodeInfo[]; margin: number; totals: Map<string, AcademyTotals>; onStudents: (uid: string) => void }) {
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<GuruAcademy | 'new' | null>(null);
  const [password, setPassword] = useState<GuruAcademy | null>(null);
  const [remove, setRemove] = useState<GuruAcademy | null>(null);
  const [busy, setBusy] = useState('');
  const byCode = new Map(codes.map((c) => [c.code, c]));
  const rows = academies.filter((a) => matches(search, a.academy, a.name, a.loginId, a.phone, a.city, a.partnerCode));

  const run = async (key: string, what: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await what();
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(describeError(e));
      return false;
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {academies.length > 5 ? <SearchBox value={search} onChange={setSearch} placeholder="Search academy, Guru, ID or phone" className="w-full sm:w-80" /> : <span />}
        <Button size="sm" onClick={() => setForm('new')}><Plus aria-hidden="true" /> Add academy</Button>
      </div>
      {academies.length === 0 && <EmptyState icon={BookOpen} as="h2" title="No academies yet" description="Add an academy to make its user ID and password, then give them to the Guru." />}
      <ul className="space-y-4">
        {rows.map((a) => {
          const t = totals.get(a.uid) ?? { enrolled: 0, registered: 0, fees: 0, kits: 0, purchased: 0 };
          return (
            <li key={a.uid} className="rounded-card border border-border bg-card p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-words text-base font-semibold text-foreground">{a.academy}</h2>
                  <p className="break-words text-sm text-muted-foreground">Guru: {a.name} · {a.city} · <span className="tabular-nums">{a.phone}</span></p>
                  <p className="text-sm text-muted-foreground">User ID: <span className="font-semibold tabular-nums text-foreground">{a.loginId}</span></p>
                </div>
                <div className="flex items-center gap-3">
                  {a.active ? <StatusBadge tone="success" icon={CircleCheck} label="Active" /> : <StatusBadge tone="neutral" icon={CircleX} label="Inactive" />}
                  <Switch
                    checked={a.active}
                    disabled={busy === `s${a.uid}`}
                    aria-label={`${a.academy} is active`}
                    onCheckedChange={(on) => void run(`s${a.uid}`, () => setGuruActive(a.uid, on), on ? `${a.academy} is active` : `${a.academy} is inactive. Its login no longer opens the portal.`)}
                  />
                </div>
              </div>
              <div className="mt-4 border-t border-border pt-4"><MarginSplit academy={a} info={byCode.get(a.partnerCode)} margin={margin} /></div>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 text-sm tabular-nums sm:grid-cols-5">
                {([['Enrolled', formatNumber(t.enrolled)], ['Registered', formatNumber(t.registered)], ['Registration fees', formatINR(t.fees)], ['Kits bought', formatNumber(t.kits)], ['Course purchases', formatINR(t.purchased)]] as const).map(([k, v]) => (
                  <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold text-foreground">{v}</dd></div>
                ))}
              </dl>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                <Button size="sm" variant="outline" onClick={() => onStudents(a.uid)} disabled={!t.enrolled}>Students</Button>
                <Button size="sm" variant="outline" onClick={() => setForm(a)}><Pencil aria-hidden="true" /> Edit</Button>
                <Button size="sm" variant="outline" onClick={() => setPassword(a)}><KeyRound aria-hidden="true" /> New password</Button>
                <Button size="sm" variant="destructive" onClick={() => setRemove(a)}><Trash2 aria-hidden="true" /> Deactivate</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {academies.length > 0 && rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No academies match.</p>}

      {form && <AcademyDialog academy={form === 'new' ? null : form} codes={codes} margin={margin} suggestedId={nextLoginId(academies)} onClose={() => setForm(null)} />}
      {password && <PasswordDialog academy={password} onClose={() => setPassword(null)} />}
      <AlertDialog open={!!remove} onOpenChange={(o) => !o && !busy && setRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {remove?.academy}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the login, the academy and its students from all lists. It cannot be undone. Bills and orders stay for your accounts. To stop the login only for some time, switch it to Inactive instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busy}>Keep</AlertDialogCancel>
            <AlertDialogAction
              disabled={!!busy}
              onClick={(e) => {
                e.preventDefault();
                if (remove) void run('delete', () => deleteGuruAcademy(remove.uid), `${remove.academy} deleted`).then((ok) => ok && setRemove(null));
              }}
            >
              {busy === 'delete' && <Spinner />} Delete academy
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const NO_CODE = 'none';

function AcademyDialog({ academy, codes, margin, suggestedId, onClose }: { academy: GuruAcademy | null; codes: CodeInfo[]; margin: number; suggestedId: string; onClose: () => void }) {
  const codeId = useId();
  const switchId = useId();
  const [f, setF] = useState({
    academy: academy?.academy ?? '',
    name: academy?.name ?? '',
    phone: academy?.phone ?? '',
    city: academy?.city ?? '',
    partnerCode: academy?.partnerCode ?? '',
    incentiveOn: academy?.incentiveOn ?? false,
    incentivePercent: academy?.incentivePercent ? String(academy.incentivePercent) : '',
    incentiveFor: academy?.incentiveFor ?? '',
    loginId: academy?.loginId ?? suggestedId,
  });
  const [password, setPassword] = useState(makePassword);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const info = codes.find((c) => c.code === f.partnerCode);
  const shared = info ? info.guruPercent + info.partnerPercent : 0;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found: FormErrors = { ...checkGuruAcademy(f).errors };
    if (!academy) {
      if (!GURU_LOGIN_RE.test(cleanGuruLoginId(f.loginId))) found.loginId = 'User ID: 4 to 16 letters and numbers.';
      if (password.length < 8) found.password = 'Password: 8 to 64 characters.';
    }
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      if (academy) {
        await editGuruAcademy(academy.uid, f);
        toast.success('Academy saved');
        onClose();
      } else {
        await createGuruAcademy(f, password);
        setDone(true);
      }
    } catch (err) {
      if (err instanceof GuruFormError) {
        setErrors(err.errors);
        focusFirstError(el);
      } else setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) return <LoginReady academy={{ academy: f.academy, loginId: cleanGuruLoginId(f.loginId) }} password={password} title="Academy added" onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{academy ? 'Edit academy' : 'Add academy'}</DialogTitle>
          <DialogDescription>{academy ? `User ID ${academy.loginId}` : 'You make the login here and give it to the Guru.'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field label="Academy name" value={f.academy} onChange={(v) => set({ academy: v })} error={errors.academy} maxLength={80} autoComplete="off" />
            <Field label="Guru name" value={f.name} onChange={(v) => set({ name: v })} error={errors.name} maxLength={60} autoComplete="off" />
            <Field label="Phone number" value={f.phone} onChange={(v) => set({ phone: v })} error={errors.phone} type="tel" inputMode="tel" maxLength={16} autoComplete="off" />
            <Field label="City" value={f.city} onChange={(v) => set({ city: v })} error={errors.city} maxLength={60} autoComplete="off" />
            {!academy && (
              <>
                <Field label="User ID" value={f.loginId} onChange={(v) => set({ loginId: v.toUpperCase().replace(/[^A-Z0-9]/g, '') })} error={errors.loginId} maxLength={16} autoComplete="off" />
                <div>
                  <Field label="Password" value={password} onChange={setPassword} error={errors.password} maxLength={64} autoComplete="off" />
                  <Button type="button" variant="ghost" size="sm" className="-ml-2 mt-1 px-2" onClick={() => setPassword(makePassword())}>Make a new one</Button>
                </div>
              </>
            )}
          </div>
          <div>
            <Label htmlFor={codeId}>Permanent discount code (commission partner)</Label>
            <Select value={f.partnerCode || NO_CODE} onValueChange={(v) => set({ partnerCode: v === NO_CODE ? '' : v })}>
              <SelectTrigger id={codeId} className="mt-1.5 text-left" aria-invalid={errors.partnerCode ? true : undefined}><SelectValue /></SelectTrigger>
              <SelectContent className="max-w-[calc(100vw-2rem)]">
                <SelectItem value={NO_CODE}>No code</SelectItem>
                {f.partnerCode && !info && <SelectItem value={f.partnerCode}>{f.partnerCode} (not active)</SelectItem>}
                {codes.map((c) => <SelectItem key={c.code} value={c.code}>{c.code} · {c.name} · Guru {c.guruPercent}% + partner {c.partnerPercent}%</SelectItem>)}
              </SelectContent>
            </Select>
            <p className={`mt-1 text-xs ${errors.partnerCode ? 'text-destructive' : 'text-muted-foreground'}`}>
              {errors.partnerCode || <>The percentages of a code are changed in <Link to="/admin/partners" className="font-medium text-primary underline-offset-4 hover:underline">Partners</Link>.</>}
            </p>
            {shared > margin && <Notice tone="warning" compact className="mt-2">Guru {info!.guruPercent}% + partner {info!.partnerPercent}% is {shared}%, more than your {margin}% margin.</Notice>}
          </div>
          <div className="border-t border-border pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor={switchId}>Incentive for junior teachers or sales person</Label>
                <p className="mt-0.5 text-xs text-muted-foreground">Comes out of the Guru's own share. The Guru sees it only when this is on.</p>
              </div>
              <Switch id={switchId} checked={f.incentiveOn} onCheckedChange={(incentiveOn) => set({ incentiveOn })} />
            </div>
            {f.incentiveOn && (
              <div className="mt-4 grid gap-x-4 gap-y-5 sm:grid-cols-2">
                <Field label="Incentive %" value={f.incentivePercent} onChange={(v) => set({ incentivePercent: v.replace(/[^\d.]/g, '').slice(0, 5) })} error={errors.incentivePercent} inputMode="decimal" hint="For example 5 or 10" />
                <Field label="For whom (optional)" value={f.incentiveFor} onChange={(v) => set({ incentiveFor: v })} error={errors.incentiveFor} maxLength={60} placeholder="Junior teachers" />
              </div>
            )}
          </div>
          {problem && <Notice tone="danger" compact>{problem}</Notice>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Spinner />} {academy ? 'Save' : 'Add academy'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ academy, onClose }: { academy: GuruAcademy; onClose: () => void }) {
  const [password, setPassword] = useState(makePassword);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError('Password: 8 to 64 characters.');
    setBusy(true);
    setError('');
    try {
      await setGuruPassword(academy.uid, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof GuruFormError ? err.errors.password : describeError(err));
      setBusy(false);
    }
  };
  if (done) return <LoginReady academy={academy} password={password} title="Password changed" onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New password</DialogTitle>
          <DialogDescription>{academy.academy} · {academy.loginId}. The old password stops working.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <Field label="Password" value={password} onChange={setPassword} error={error} maxLength={64} autoComplete="off" />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Spinner />} Save password</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LoginReady({ academy, password, title, onClose }: { academy: { academy: string; loginId: string }; password: string; title: string; onClose: () => void }) {
  const rows: Array<[string, ReactNode]> = [['Login page', `${window.location.origin}/guru`], ['User ID', academy.loginId], ['Password', password]];
  const copy = () =>
    navigator.clipboard.writeText(loginMessage(academy, password)).then(() => toast.success('Login details copied'), () => toast.error('Could not copy. Please copy them by hand.'));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Give these login details to {academy.academy}. The password is not shown again.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-card border border-border p-4 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold text-foreground [overflow-wrap:anywhere]">{v}</dd></div>
          ))}
        </dl>
        <DialogFooter>
          <Button variant="outline" onClick={copy}><Copy aria-hidden="true" /> Copy details</Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
