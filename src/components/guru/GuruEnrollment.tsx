import { useState, type FormEvent } from 'react';
import { CircleCheck, Clock, Pencil, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { EditStudentDialog, EMPTY_STUDENT, Field, focusFirstError, matches, SearchBox, StudentFields, type FormErrors, type StudentForm } from '@/components/guru/GuruForms';
import { Count, GURU_PANEL, GuruTitle } from '@/components/guru/GuruLayout';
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
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { describeError } from '@/lib/errorMessage';
import { checkGuruStudent } from '@/lib/guru';
import { enrollGuruStudent, GuruFormError, removeGuruStudent, type GuruAcademy, type GuruStudent } from '@/services/guruService';

export const StageBadge = ({ registered }: { registered: boolean }) =>
  registered ? <StatusBadge tone="success" icon={CircleCheck} label="Registered" /> : <StatusBadge tone="warning" icon={Clock} label="Enrolled" />;

/** Section 1: add a student. No payment here. */
export function GuruEnrollment({ academy, students }: { academy: GuruAcademy; students: GuruStudent[] }) {
  const [form, setForm] = useState<StudentForm>(EMPTY_STUDENT);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<GuruStudent | null>(null);
  const [remove, setRemove] = useState<GuruStudent | null>(null);
  const [removing, setRemoving] = useState(false);
  const shown = students.filter((s) => matches(search, s.name, s.studentNo, s.parentName, s.phone, s.email));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const found = checkGuruStudent({ ...form }).errors;
    setErrors(found);
    setProblem('');
    if (Object.keys(found).length) return focusFirstError(el);
    setBusy(true);
    try {
      const no = await enrollGuruStudent({ ...form });
      toast.success(`${form.name.trim()} is enrolled. Student ID: ${no}`);
      setForm(EMPTY_STUDENT);
      // The next student is usually typed right after this one.
      requestAnimationFrame(() => el.querySelector('input')?.focus());
    } catch (err) {
      if (err instanceof GuruFormError) {
        setErrors(err.errors);
        focusFirstError(el);
      } else setProblem(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async () => {
    if (!remove) return;
    setRemoving(true);
    try {
      await removeGuruStudent(remove.id);
      toast.success(`${remove.name} removed`);
      setRemove(null);
    } catch (e) {
      toast.error(describeError(e));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <GuruTitle title="Student Enrollment">Add your students here. There is no payment in this step.</GuruTitle>
      <section aria-label="Enroll a student" className={GURU_PANEL}>
        <form onSubmit={submit} noValidate>
          <StudentFields form={form} errors={errors} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
          <div className="mt-5 grid gap-x-4 gap-y-5 border-t border-foreground/10 pt-5 sm:grid-cols-2">
            <Field label="Guru name" value={academy.name} onChange={() => undefined} readOnly inputClassName="bg-muted" />
            <Field label="Academy name" value={academy.academy} onChange={() => undefined} readOnly inputClassName="bg-muted" />
          </div>
          {problem && <Notice tone="danger" compact className="mt-5">{problem}</Notice>}
          <Button type="submit" size="lg" className="mt-6 w-full sm:w-auto" disabled={busy}>{busy ? <Spinner /> : <UserPlus aria-hidden="true" />} Enroll student</Button>
        </form>
      </section>

      <section aria-labelledby="ge-list" className={`${GURU_PANEL} mt-6`}>
        <h2 id="ge-list" className="font-heading text-xl font-semibold tracking-tight text-foreground">All students{students.length > 0 && <Count n={students.length} />}</h2>
        {students.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No students yet. Enroll the first one above.</p>
        ) : (
          <>
            {students.length > 8 && <SearchBox value={search} onChange={setSearch} placeholder="Search name, ID, parent or phone" className="mt-4" />}
            <ul className="mt-3 divide-y divide-foreground/10 border-t border-foreground/10">
              {shown.map((s) => (
                <li key={s.id} className="flex items-start gap-3 py-4">
                  <div className="min-w-0 flex-1 sm:grid sm:grid-cols-2 sm:gap-4">
                    <div>
                      <p className="break-words font-semibold text-foreground">{s.name} <span className="text-sm font-normal text-muted-foreground">· {s.age} yrs</span></p>
                      <p className="text-xs tabular-nums text-muted-foreground">{s.studentNo}</p>
                      <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">Parent: {s.parentName}, <span className="tabular-nums">{s.phone}</span><br />{s.email}</p>
                    </div>
                    <div className="mt-2 sm:mt-0">
                      <StageBadge registered={s.registered} />
                      {s.registered && <p className="mt-1 text-sm text-muted-foreground">{s.courses.length ? s.courses.map((c) => c.name).join(', ') : 'Course purchase pending'}</p>}
                    </div>
                  </div>
                  <div className="flex shrink-0 justify-end sm:w-20">
                    <IconButton size="sm" label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil /></IconButton>
                    {!s.registered && <IconButton size="sm" label={`Remove ${s.name}`} onClick={() => setRemove(s)}><Trash2 /></IconButton>}
                  </div>
                </li>
              ))}
              {shown.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No students match.</li>}
            </ul>
          </>
        )}
      </section>

      {edit && <EditStudentDialog student={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast.success('Student saved'); }} />}
      <AlertDialog open={!!remove} onOpenChange={(o) => !o && !removing && setRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {remove?.name}?</AlertDialogTitle>
            <AlertDialogDescription>The student leaves your list. Nothing was paid for this student.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Keep</AlertDialogCancel>
            <AlertDialogAction disabled={removing} onClick={(e) => { e.preventDefault(); void confirmRemove(); }}>{removing && <Spinner />} Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
