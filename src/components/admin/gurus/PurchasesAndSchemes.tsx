import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Gift, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/EmptyState';
import { schemeText } from '@/components/guru/GuruDashboard';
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
import { IconButton } from '@/components/ui/icon-button';
import { Notice } from '@/components/ui/notice';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, plural } from '@/lib/format';
import { guruScheme, type GuruScheme } from '@/lib/guru';
import { deleteGuruScheme, saveGuruScheme, type GuruBill, type GuruSplit } from '@/services/guruService';

/** Every bill: registrations and course purchases, with the scheme and who earned how much. */
export function Purchases({ bills, splits }: { bills: GuruBill[]; splits: Map<string, GuruSplit> }) {
  const [type, setType] = useState<'all' | GuruBill['type']>('all');
  const [search, setSearch] = useState('');
  if (bills.length === 0) return <EmptyState icon={Receipt} as="h2" title="No purchases yet" description="Registration payments and course purchases of the academies show here with their bills." />;
  const rows = bills.filter((b) => (type === 'all' || b.type === type) && matches(search, b.no, b.guru.academy, b.guru.name, b.guru.loginId, b.productName, b.scheme, b.orderNo));
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <SearchBox value={search} onChange={setSearch} placeholder="Search academy, bill, course or scheme" />
        <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
          <SelectTrigger aria-label="Show"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All bills</SelectItem>
            <SelectItem value="course">Course purchases</SelectItem>
            <SelectItem value="registration">Registrations</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <ul className="divide-y divide-border rounded-card border border-border bg-card">
        {rows.map((b) => {
          const s = splits.get(b.orderId);
          return (
            <li key={b.id} className="p-4 sm:px-6">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="break-words font-semibold text-foreground">{b.guru.academy} <span className="text-sm font-normal text-muted-foreground">{b.guru.loginId}</span></p>
                  <p className="break-words text-sm text-foreground">
                    {b.type === 'registration' ? `Registration of ${plural(b.students.length, 'student')}` : `${b.productName}: ${plural(b.paidKits, 'kit')} billed`}
                    {b.freeKits > 0 && `, ${b.freeKits} free`}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">{b.no} · {formatDate(new Date(b.createdAtMs))}{b.discountCode && ` · Code ${b.discountCode}`}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {b.scheme && <StatusBadge tone="info" icon={Gift} label={`Scheme: ${b.scheme}`} />}
                    {b.cancelled && <StatusBadge tone="neutral" label="Cancelled" />}
                  </div>
                </div>
                <p className="text-lg font-semibold tabular-nums text-foreground">{formatINR(b.total)}</p>
                <div className="flex flex-wrap gap-2">
                  {b.orderId && <Button asChild size="sm" variant="outline"><Link to={`/admin/orders/${b.orderId}`}>Order</Link></Button>}
                  <Button asChild size="sm" variant="outline"><Link to={`/guru/bill/${b.id}`}><FileText aria-hidden="true" /> Bill</Link></Button>
                </div>
              </div>
              {s && !b.cancelled && (
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-border pt-3 text-sm tabular-nums sm:grid-cols-4">
                  <div><dt className="text-xs text-muted-foreground">Guru discount</dt><dd className="font-semibold text-foreground">{formatINR(s.guruAmount)} <span className="font-normal text-muted-foreground">({s.guruPercent}%)</span></dd></div>
                  {s.incentiveAmount > 0 && <div><dt className="text-xs text-muted-foreground">Of it, incentive{b.incentive?.to && ` for ${b.incentive.to}`}</dt><dd className="font-semibold text-foreground">{formatINR(s.incentiveAmount)} <span className="font-normal text-muted-foreground">({s.incentivePercent}%)</span></dd></div>}
                  <div><dt className="text-xs text-muted-foreground">Partner{s.partnerName && ` ${s.partnerName}`}</dt><dd className="font-semibold text-foreground">{formatINR(s.partnerAmount)} <span className="font-normal text-muted-foreground">({s.partnerPercent}% of the paid price)</span></dd></div>
                </dl>
              )}
              {b.paidTwice.length > 0 && <Notice tone="warning" compact className="mt-3" title="Paid twice">Already registered before this payment: {b.paidTwice.join(', ')}. Refund this part in Razorpay.</Notice>}
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No bills match.</p>}
    </>
  );
}

const NEW: GuruScheme = { id: '', name: '', kind: 'free', buy: 0, free: 0, gift: '', active: true };

export function Schemes({ schemes }: { schemes: GuruScheme[] }) {
  const [form, setForm] = useState<GuruScheme | null>(null);
  const [remove, setRemove] = useState<GuruScheme | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await what();
      toast.success(done);
      setRemove(null);
    } catch (e) {
      toast.error(describeError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">Schemes you switch on show in every academy's dashboard and in Course Purchase.</p>
        <Button size="sm" onClick={() => setForm(NEW)}><Plus aria-hidden="true" /> Add scheme</Button>
      </div>
      {schemes.length === 0 ? (
        <EmptyState icon={Gift} as="h2" title="No schemes yet" description="For example 1+1, 4+1, 8+1, or a gold coin on a bulk purchase." />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-card">
          {schemes.map((s) => (
            <li key={s.id} className="flex items-center gap-3 p-4 sm:px-6">
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold text-foreground">{s.name}</p>
                <p className="break-words text-sm text-muted-foreground">{schemeText(s)}</p>
              </div>
              <span className="text-sm text-muted-foreground">{s.active ? 'On' : 'Off'}</span>
              <Switch checked={s.active} disabled={busy} aria-label={`${s.name} is on`} onCheckedChange={(active) => void run(() => saveGuruScheme({ ...s, active }), `${s.name} is ${active ? 'on' : 'off'}`)} />
              <IconButton size="sm" label={`Edit ${s.name}`} onClick={() => setForm(s)}><Pencil /></IconButton>
              <IconButton size="sm" label={`Delete ${s.name}`} onClick={() => setRemove(s)}><Trash2 /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {form && <SchemeDialog scheme={form} onClose={() => setForm(null)} />}
      <AlertDialog open={!!remove} onOpenChange={(o) => !o && !busy && setRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {remove?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Purchases already made with it keep their free kits and bills.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); if (remove) void run(() => deleteGuruScheme(remove.id), 'Scheme deleted'); }}>{busy && <Spinner />} Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SchemeDialog({ scheme, onClose }: { scheme: GuruScheme; onClose: () => void }) {
  const [f, setF] = useState({ name: scheme.name, kind: scheme.kind, buy: scheme.buy ? String(scheme.buy) : '', free: scheme.free ? String(scheme.free) : '', gift: scheme.gift });
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 3);
  const preview = guruScheme('', { ...f, active: true });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found: FormErrors = {};
    if (f.name.trim().length < 2) found.name = 'Enter a name, for example 4+1.';
    if (Number(f.buy) < 1) found.buy = 'Enter how many kits to buy.';
    if (f.kind === 'free' && Number(f.free) < 1) found.free = 'Enter how many kits are free.';
    if (f.kind === 'gift' && f.gift.trim().length < 2) found.gift = 'Enter the gift, for example 1 gold coin.';
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length || !preview) return focusFirstError(el);
    setBusy(true);
    try {
      await saveGuruScheme({ ...preview, id: scheme.id, active: scheme.active });
      toast.success('Scheme saved');
      onClose();
    } catch (err) {
      setProblem(describeError(err));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{scheme.id ? 'Edit scheme' : 'Add scheme'}</DialogTitle>
          <DialogDescription>The Guru pays for the bought kits. The free kits or the gift are sent by you.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <RadioGroup value={f.kind} onValueChange={(v) => set({ kind: v as GuruScheme['kind'] })} aria-label="What the scheme gives" className="grid-cols-2">
            {([['free', 'Free kits'], ['gift', 'A gift']] as const).map(([v, label]) => (
              <label key={v} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-foreground"><RadioGroupItem value={v} aria-label={label} /> {label}</label>
            ))}
          </RadioGroup>
          <Field label="Name" value={f.name} onChange={(name) => set({ name })} error={errors.name} maxLength={60} placeholder={f.kind === 'free' ? '4+1' : 'Gold coin offer'} autoComplete="off" />
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field label={f.kind === 'free' ? 'Kits to buy' : 'Kits to buy, at least'} value={f.buy} onChange={(v) => set({ buy: digits(v) })} error={errors.buy} inputMode="numeric" autoComplete="off" />
            {f.kind === 'free'
              ? <Field label="Kits free" value={f.free} onChange={(v) => set({ free: digits(v) })} error={errors.free} inputMode="numeric" autoComplete="off" />
              : <Field label="Gift" value={f.gift} onChange={(gift) => set({ gift })} error={errors.gift} maxLength={80} placeholder="1 gold coin" autoComplete="off" />}
          </div>
          {preview && <p className="text-sm text-muted-foreground">Gurus see: {schemeText(preview)}.{preview.kind === 'free' && ` It repeats: ${preview.buy * 2} bought, ${preview.free * 2} free.`}</p>}
          {problem && <Notice tone="danger" compact>{problem}</Notice>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Spinner />} Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
