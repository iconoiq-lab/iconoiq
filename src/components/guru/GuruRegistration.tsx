import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { PickList } from '@/components/guru/GuruForms';
import { Count, GURU_PANEL, GuruTitle } from '@/components/guru/GuruLayout';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, plural } from '@/lib/format';
import { guruRegistrationTotal, type GuruFees } from '@/lib/guru';
import { payGuruRegistration, type GuruAcademy, type GuruBill, type GuruStudent, type RegistrationResult } from '@/services/guruService';
import { PaymentCancelledError } from '@/services/razorpayService';

export const Row = ({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) => (
  <div className={`flex items-baseline justify-between gap-4 text-sm ${strong ? 'border-t border-foreground/10 pt-3' : ''}`}>
    <dt className={strong ? 'font-semibold text-foreground' : 'text-muted-foreground'}>{label}</dt>
    <dd className={`text-right tabular-nums text-foreground ${strong ? 'text-xl font-semibold' : ''}`}>{children}</dd>
  </div>
);

/** Section 2: pay the registration fee for one or many enrolled students. */
export function GuruRegistration({ academy, students, bills, fees }: { academy: GuruAcademy; students: GuruStudent[]; bills: GuruBill[]; fees: GuruFees }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<(RegistrationResult & { count: number }) | null>(null);
  const enrolled = students.filter((s) => !s.registered);
  const registered = students.filter((s) => s.registered);
  const mine = bills.filter((b) => b.type === 'registration');
  const chosen = enrolled.filter((s) => picked.includes(s.id)).map((s) => s.id);
  const sums = guruRegistrationTotal(chosen.length, fees);

  const pay = async () => {
    setBusy(true);
    setProblem('');
    setResult(null);
    try {
      const r = await payGuruRegistration(chosen, { name: academy.name, contact: academy.phone });
      setResult({ ...r, count: chosen.length });
      setPicked([]);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setProblem(e instanceof PaymentCancelledError ? 'Payment not completed. The students are not registered yet.' : describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <GuruTitle title="Student Registration">Tick the enrolled students and pay {formatINR(fees.fee)} for each one. They are registered as soon as the payment is successful.</GuruTitle>
      {result && (
        result.state === 'registered' ? (
          <Notice tone="success" title="Payment successful" className="mb-6" action={<><Button asChild size="sm"><Link to={`/guru/bill/${result.billId}`}>View bill</Link></Button><Button asChild size="sm" variant="outline"><Link to="/guru/courses">Go to Course Purchase</Link></Button></>}>
            {result.count === 1 ? 'The student is registered.' : `${result.count} students are registered.`}
          </Notice>
        ) : (
          <Notice tone="info" title="Payment received, waiting for the bank" className="mb-6">The students are registered as soon as the bank confirms it. Please do not pay again. Open this page again in a few minutes.</Notice>
        )
      )}

      <section aria-labelledby="gr-pick" className={GURU_PANEL}>
        <h2 id="gr-pick" className="font-heading text-xl font-semibold tracking-tight text-foreground">Enrolled students{enrolled.length > 0 && <Count n={enrolled.length} />}</h2>
        {enrolled.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {students.length ? 'All your students are registered. ' : 'No students yet. '}
            <Link to="/guru/enrollment" className="font-medium text-primary underline-offset-4 hover:underline">Enroll a student</Link>
          </p>
        ) : (
          <div className="mt-3 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <PickList students={enrolled} picked={picked} onChange={setPicked} />
            <div className="border-t border-foreground/10 pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <dl className="space-y-3" aria-live="polite">
                <Row label={`${plural(chosen.length, 'student')} × ${formatINR(fees.fee)}`}>{formatINR(sums.subtotal)}</Row>
                {fees.taxPercent > 0 && <Row label={`Tax (${fees.taxPercent}%)`}>{formatINR(sums.tax)}</Row>}
                <Row label="Total" strong>{formatINR(sums.total)}</Row>
              </dl>
              {problem && <Notice tone="danger" compact className="mt-4">{problem}</Notice>}
              <Button size="lg" className="mt-4 w-full" disabled={busy || chosen.length === 0} onClick={pay}>
                {busy && <Spinner />} {chosen.length ? `Pay ${formatINR(sums.total)}` : 'Tick students to pay'}
              </Button>
            </div>
          </div>
        )}
      </section>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="gr-done" className={GURU_PANEL}>
          <h2 id="gr-done" className="font-heading text-xl font-semibold tracking-tight text-foreground">Registered students{registered.length > 0 && <Count n={registered.length} />}</h2>
          {registered.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Registered students show here after the payment.</p>}
          <ul className="mt-2 max-h-[26rem] divide-y divide-foreground/10 overflow-y-auto">
            {registered.map((s) => (
              <li key={s.id} className="py-3">
                <p className="break-words text-sm font-semibold text-foreground">{s.name}</p>
                <p className="text-xs tabular-nums text-muted-foreground">{s.studentNo} · Registered</p>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="gr-bills" className={GURU_PANEL}>
          <h2 id="gr-bills" className="font-heading text-xl font-semibold tracking-tight text-foreground">Registration bills</h2>
          {mine.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Your bill is made at once after each payment.</p> : <BillList bills={mine} />}
        </section>
      </div>
    </>
  );
}

export function BillList({ bills }: { bills: GuruBill[] }) {
  return (
    <ul className="mt-2 divide-y divide-foreground/10">
      {bills.map((b) => (
        <li key={b.id} className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold tabular-nums text-foreground">{formatINR(b.total)}</p>
            <p className="text-xs tabular-nums text-muted-foreground">{b.no} · {formatDate(new Date(b.createdAtMs))} · {plural(b.students.length, 'student')}</p>
          </div>
          <Button asChild size="sm" variant="outline"><Link to={`/guru/bill/${b.id}`}><FileText aria-hidden="true" /> Bill</Link></Button>
        </li>
      ))}
    </ul>
  );
}
