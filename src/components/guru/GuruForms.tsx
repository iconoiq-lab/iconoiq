// ============================================
// GURU PORTAL forms: a labelled field, the student's details (enrollment and
// corrections, also used by the admin) and the tick list of students.
// ============================================

import { useId, useState, type FormEvent, type HTMLInputTypeAttribute, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { describeError } from '@/lib/errorMessage';
import { checkGuruStudent, GURU_MAX_STUDENTS } from '@/lib/guru';
import { editGuruStudent, GuruFormError, type GuruStudent } from '@/services/guruService';

export interface StudentForm {
  name: string;
  age: string;
  email: string;
  parentName: string;
  phone: string;
}
export const EMPTY_STUDENT: StudentForm = { name: '', age: '', email: '', parentName: '', phone: '' };
export type FormErrors = Record<string, string | undefined>;

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  type?: HTMLInputTypeAttribute;
  inputMode?: 'numeric' | 'decimal' | 'tel' | 'email' | 'text';
  autoComplete?: string;
  maxLength?: number;
  readOnly?: boolean;
  placeholder?: string;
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

export function StudentFields({ form, errors, onChange }: { form: StudentForm; errors: FormErrors; onChange: (patch: Partial<StudentForm>) => void }) {
  return (
    <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
      <Field label="Student name" value={form.name} onChange={(name) => onChange({ name })} error={errors.name} maxLength={60} autoComplete="off" />
      <Field label="Age" value={form.age} onChange={(v) => onChange({ age: v.replace(/\D/g, '').slice(0, 2) })} error={errors.age} inputMode="numeric" autoComplete="off" />
      <Field label="Email ID" value={form.email} onChange={(email) => onChange({ email })} error={errors.email} type="email" inputMode="email" maxLength={120} autoComplete="off" />
      <Field label="Parent name" value={form.parentName} onChange={(parentName) => onChange({ parentName })} error={errors.parentName} maxLength={60} autoComplete="off" />
      <Field label="Contact number" value={form.phone} onChange={(phone) => onChange({ phone })} error={errors.phone} type="tel" inputMode="tel" maxLength={16} autoComplete="off" />
    </div>
  );
}

/** Correct a student. The teacher uses it for their own students, the admin for any. */
export function EditStudentDialog({ student, onClose, onSaved }: { student: GuruStudent; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<StudentForm>({ name: student.name, age: String(student.age), email: student.email, parentName: student.parentName, phone: student.phone });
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit student</DialogTitle>
          <DialogDescription>{student.name} · {student.studentNo}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-5">
          <StudentFields form={form} errors={errors} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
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

export function SearchBox({ value, onChange, placeholder, className = '' }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="pl-9" />
    </div>
  );
}

export const matches = (q: string, ...parts: string[]) => !q.trim() || parts.join(' ').toLowerCase().includes(q.trim().toLowerCase());

/** Tick one or many students. `max` stops further ticks (free kits). */
export function PickList({ students, picked, onChange, max = GURU_MAX_STUDENTS }: { students: GuruStudent[]; picked: string[]; onChange: (ids: string[]) => void; max?: number }) {
  const [search, setSearch] = useState('');
  const chosen = new Set(picked);
  const shown = students.filter((s) => matches(search, s.name, s.studentNo, s.parentName, s.phone));
  const all = shown.length > 0 && shown.every((s) => chosen.has(s.id));
  const toggle = (id: string) => onChange(chosen.has(id) ? picked.filter((x) => x !== id) : [...picked, id].slice(0, max));
  const toggleAll = () => {
    const ids = shown.map((s) => s.id);
    onChange(all ? picked.filter((x) => !ids.includes(x)) : [...new Set([...picked, ...ids])].slice(0, max));
  };
  return (
    <div>
      {students.length > 8 && <SearchBox value={search} onChange={setSearch} placeholder="Search student" className="mb-3" />}
      {shown.length > 1 && max > 1 && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-foreground/10 pb-1 text-sm font-medium text-foreground">
          <Checkbox checked={all} onCheckedChange={toggleAll} /> Select all ({shown.length})
        </label>
      )}
      <ul className="max-h-[26rem] divide-y divide-foreground/10 overflow-y-auto overscroll-contain">
        {shown.map((s) => (
          <li key={s.id}>
            <label className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
              <Checkbox checked={chosen.has(s.id)} disabled={!chosen.has(s.id) && picked.length >= max} onCheckedChange={() => toggle(s.id)} aria-label={`Select ${s.name}`} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-semibold text-foreground">{s.name}</span>
                <span className="block text-xs tabular-nums text-muted-foreground">{s.studentNo} · {s.age} yrs · Parent: {s.parentName}</span>
              </span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No students match.</li>}
      </ul>
    </div>
  );
}
