// ============================================
// GURU PORTAL forms: the student's fields (registration, correction, admin
// correction) and the teacher's own details.
// ============================================

import { useId, useState, type FormEvent, type HTMLInputTypeAttribute, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { describeError } from '@/lib/errorMessage';
import { formatINR } from '@/lib/format';
import { checkGuruProfile, checkGuruStudent } from '@/lib/guru';
import type { Product } from '@/services/productService';
import { editGuruStudent, GuruFormError, saveGuruProfile, type GuruProfile, type GuruStudent } from '@/services/guruService';

export interface StudentForm {
  name: string;
  age: string;
  parentPhone: string;
  parentEmail: string;
  guruName: string;
  productId: string;
}
export const EMPTY_STUDENT: StudentForm = { name: '', age: '', parentPhone: '', parentEmail: '', guruName: '', productId: '' };
export type FormErrors = Record<string, string | undefined>;

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  type?: HTMLInputTypeAttribute;
  inputMode?: 'numeric' | 'tel' | 'email' | 'text';
  autoComplete?: string;
  maxLength?: number;
  className?: string;
  inputClassName?: string;
}

export function Field({ label, value, onChange, error, hint, className, inputClassName, ...input }: FieldProps) {
  const id = useId();
  const note = error || hint;
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        className={`mt-1.5 ${inputClassName ?? ''}`}
        {...input}
      />
      {note && (
        <p id={`${id}-note`} className={`mt-1 text-xs ${error ? 'text-destructive' : 'text-muted-foreground'}`}>{note}</p>
      )}
    </div>
  );
}

/** Moves the keyboard to the first field with an error, once it has rendered. */
export const focusFirstError = (form: HTMLFormElement) =>
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

export function StudentFields({
  form,
  errors,
  kits,
  onChange,
  kitLocked,
}: {
  form: StudentForm;
  errors: FormErrors;
  kits: Product[];
  onChange: (patch: Partial<StudentForm>) => void;
  /** The kit's name when it is already paid and can no longer change. */
  kitLocked?: string;
}) {
  const kitId = useId();
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-5">
      <Field className="col-span-2 sm:col-span-1" label="Student name" value={form.name} onChange={(name) => onChange({ name })} error={errors.name} maxLength={60} autoComplete="off" />
      <Field className="col-span-2 sm:col-span-1" label="Age" value={form.age} onChange={(v) => onChange({ age: v.replace(/\D/g, '').slice(0, 2) })} error={errors.age} inputMode="numeric" autoComplete="off" />
      <Field className="col-span-2 sm:col-span-1" label="Parent phone number" value={form.parentPhone} onChange={(parentPhone) => onChange({ parentPhone })} error={errors.parentPhone} type="tel" inputMode="tel" maxLength={16} autoComplete="off" />
      <Field className="col-span-2 sm:col-span-1" label="Parent email ID" value={form.parentEmail} onChange={(parentEmail) => onChange({ parentEmail })} error={errors.parentEmail} type="email" inputMode="email" maxLength={120} autoComplete="off" />
      <Field className="col-span-2" label="Guru name" value={form.guruName} onChange={(guruName) => onChange({ guruName })} error={errors.guruName} hint="The teacher who takes this student's class." maxLength={60} autoComplete="off" />
      <div className="col-span-2">
        <Label htmlFor={kitId}>Course kit</Label>
        {kitLocked ? (
          <p id={kitId} className="mt-1.5 text-sm text-foreground">{kitLocked} <span className="text-muted-foreground">(paid, cannot change)</span></p>
        ) : (
          <>
            <Select value={form.productId || undefined} onValueChange={(productId) => onChange({ productId })}>
              <SelectTrigger id={kitId} className="mt-1.5 text-left" aria-invalid={errors.productId ? true : undefined} aria-describedby={errors.productId ? `${kitId}-note` : undefined}>
                <SelectValue placeholder="Choose the course the student joins" />
              </SelectTrigger>
              <SelectContent className="max-w-[calc(100vw-2rem)]">
                {kits.map((k) => (
                  <SelectItem key={k.id} value={k.id!}>
                    {k.name} · {formatINR(k.price)}{(k.inventory?.stock ?? 0) > 0 ? '' : ' · out of stock'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.productId && <p id={`${kitId}-note`} className="mt-1 text-xs text-destructive">{errors.productId}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** Correct a student. The teacher uses it for their own students, the admin for any. */
export function EditStudentDialog({ student, kits, onClose, onSaved }: { student: GuruStudent; kits: Product[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<StudentForm>({
    name: student.name,
    age: String(student.age),
    parentPhone: student.parentPhone,
    parentEmail: student.parentEmail,
    guruName: student.guruName,
    productId: student.productId,
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // A kit that left the shop stays selectable here, so other details can still be corrected.
  const options = kits.some((k) => k.id === student.productId) ? kits : [{ id: student.productId, name: student.productName, price: 0 } as Product, ...kits];

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found = checkGuruStudent({ ...form }).errors;
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      await editGuruStudent(student.id, { ...form });
      onSaved();
    } catch (err) {
      if (err instanceof GuruFormError) setErrors(err.errors);
      else setProblem(describeError(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit student</DialogTitle>
          <DialogDescription>Correct the details of {student.name}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <StudentFields form={form} errors={errors} kits={options} onChange={(p) => setForm((f) => ({ ...f, ...p }))} kitLocked={student.kitPaid ? student.productName : undefined} />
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

/** The teacher's own details: first visit and later corrections. */
export function ProfileForm({
  profile,
  start,
  onSaved,
  onCancel,
}: {
  profile: GuruProfile | null;
  start?: { name?: string; phone?: string };
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState({
    name: profile?.name ?? start?.name ?? '',
    academy: profile?.academy ?? '',
    phone: profile?.phone ?? start?.phone ?? '',
    city: profile?.city ?? '',
    partnerCode: profile?.partnerCode ?? '',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found = checkGuruProfile(form).errors;
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      await saveGuruProfile(form);
      onSaved();
    } catch (err) {
      if (err instanceof GuruFormError) {
        setErrors(err.errors);
        focusFirstError(el);
      } else setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid grid-cols-2 gap-x-4 gap-y-5">
        <Field className="col-span-2 sm:col-span-1" label="Your name" value={form.name} onChange={(name) => set({ name })} error={errors.name} maxLength={60} autoComplete="name" />
        <Field className="col-span-2 sm:col-span-1" label="Academy name" value={form.academy} onChange={(academy) => set({ academy })} error={errors.academy} maxLength={80} autoComplete="organization" />
        <Field className="col-span-2 sm:col-span-1" label="Phone number" value={form.phone} onChange={(phone) => set({ phone })} error={errors.phone} type="tel" inputMode="tel" maxLength={16} autoComplete="tel" />
        <Field className="col-span-2 sm:col-span-1" label="City" value={form.city} onChange={(city) => set({ city })} error={errors.city} maxLength={60} autoComplete="address-level2" />
        <Field
          className="col-span-2"
          label="Partner code (optional)"
          value={form.partnerCode}
          onChange={(v) => set({ partnerCode: v.toUpperCase() })}
          error={errors.partnerCode}
          hint="The code your partner gave you. Its discount is applied to your course kits."
          maxLength={20}
          autoComplete="off"
          inputClassName="uppercase"
        />
      </div>
      {problem && <Notice tone="danger" compact>{problem}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>}
        <Button type="submit" disabled={busy}>{busy && <Spinner />} {profile ? 'Save' : 'Open my portal'}</Button>
      </div>
    </form>
  );
}
