import { Link } from 'react-router-dom';
import { Copy, Gift } from 'lucide-react';
import { toast } from 'sonner';
import { GURU_PANEL, GuruTitle } from '@/components/guru/GuruLayout';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Notice } from '@/components/ui/notice';
import { formatNumber, plural } from '@/lib/format';
import type { GuruScheme } from '@/lib/guru';
import type { GuruAcademy, GuruBill, GuruStudent } from '@/services/guruService';

export const schemeText = (s: GuruScheme) =>
  s.kind === 'gift' ? `Buy ${plural(s.buy, 'kit')} or more, get ${s.gift}` : `Buy ${plural(s.buy, 'kit')}, get ${formatNumber(s.free)} free`;

export function SchemeList({ schemes }: { schemes: GuruScheme[] }) {
  return (
    <ul className="divide-y divide-foreground/10">
      {schemes.map((s) => (
        <li key={s.id} className="flex items-center gap-3 py-3">
          <Gift aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="break-words font-semibold text-foreground">{s.name}</p>
            <p className="break-words text-sm text-muted-foreground">{schemeText(s)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function GuruDashboard({ academy, students, bills, schemes, percent, waiting }: { academy: GuruAcademy; students: GuruStudent[]; bills: GuruBill[]; schemes: GuruScheme[]; percent: number; waiting: number }) {
  const enrolled = students.filter((s) => !s.registered).length;
  const registered = students.length - enrolled;
  const pending = students.filter((s) => s.registered && s.courses.length === 0).length;
  const freeKits = bills.reduce((t, b) => t + (b.cancelled ? 0 : b.kitsToGive), 0);
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error('Could not copy. Please copy it by hand.'));

  return (
    <>
      <GuruTitle title={academy.academy}>Guru: {academy.name}, {academy.city}</GuruTitle>

      <div className="space-y-3">
        {pending > 0 && (
          <Notice tone="warning" title={`Course purchase still pending for ${plural(pending, 'student')}`} action={<Button asChild size="sm"><Link to="/guru/courses">Go to Course Purchase</Link></Button>}>
            {pending === 1 ? 'This student is registered but has no course yet.' : 'These students are registered but have no course yet.'}
          </Notice>
        )}
        {enrolled > 0 && (
          <Notice tone="info" title={`Registration pending for ${plural(enrolled, 'student')}`} action={<Button asChild size="sm" variant="outline"><Link to="/guru/registration">Go to Student Registration</Link></Button>}>
            {enrolled === 1 ? 'This student is enrolled. The registration fee is not paid yet.' : 'These students are enrolled. Their registration fee is not paid yet.'}
          </Notice>
        )}
        {freeKits > 0 && (
          <Notice tone="success" title={`${plural(freeKits, 'free kit')} to give`} action={<Button asChild size="sm" variant="outline"><Link to="/guru/courses#purchases">Choose the students</Link></Button>}>
            You got free kits with a scheme. Choose which registered students get them.
          </Notice>
        )}
        {waiting > 0 && (
          <Notice tone="info" title={`${plural(waiting, 'registration payment')} being confirmed`}>
            The students are registered as soon as the bank confirms it. Open this page again in a few minutes.
          </Notice>
        )}
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="g-id" className={GURU_PANEL}>
          <h2 id="g-id" className="font-heading text-xl font-semibold tracking-tight text-foreground">Your ID and discount code</h2>
          <dl className="mt-4 divide-y divide-foreground/10 border-t border-foreground/10">
            <div className="flex items-center justify-between gap-3 py-3">
              <div><dt className="text-xs text-muted-foreground">User ID</dt><dd className="text-lg font-semibold tabular-nums text-foreground">{academy.loginId}</dd></div>
              <IconButton size="sm" label="Copy user ID" onClick={() => copy(academy.loginId, 'User ID')}><Copy /></IconButton>
            </div>
            <div className="flex items-center justify-between gap-3 py-3">
              <div>
                <dt className="text-xs text-muted-foreground">Permanent discount code</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{academy.partnerCode || 'Not set yet'}</dd>
                <dd className="text-sm text-muted-foreground">
                  {!academy.partnerCode ? `Ask ICONOIQ for your code.` : percent > 0 ? `${percent}% off every course kit` : 'This code is not working now. Please contact ICONOIQ.'}
                </dd>
              </div>
              {academy.partnerCode && <IconButton size="sm" label="Copy discount code" onClick={() => copy(academy.partnerCode, 'Discount code')}><Copy /></IconButton>}
            </div>
            {academy.incentiveOn && academy.incentivePercent > 0 && (
              <div className="py-3">
                <dt className="text-xs text-muted-foreground">Incentive{academy.incentiveFor && ` for ${academy.incentiveFor}`}</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{academy.incentivePercent}%</dd>
                <dd className="text-sm text-muted-foreground">Paid by you out of your {percent > 0 ? `${percent}%` : 'own share'}.</dd>
              </div>
            )}
          </dl>
        </section>

        <div className="space-y-6">
          <section aria-labelledby="g-count" className={GURU_PANEL}>
            <h2 id="g-count" className="font-heading text-xl font-semibold tracking-tight text-foreground">Your students</h2>
            <ol className="mt-4 divide-y divide-foreground/10 border-t border-foreground/10">
              {([['1. Enrolled', students.length, '/guru/enrollment'], ['2. Registered', registered, '/guru/registration'], ['3. Course purchased', registered - pending, '/guru/courses']] as const).map(([label, n, to]) => (
                <li key={to}>
                  <Link to={to} className="flex min-h-12 items-center justify-between gap-3 text-sm text-foreground underline-offset-4 hover:underline">
                    {label} <span className="text-lg font-semibold tabular-nums">{formatNumber(n)}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
          <section aria-labelledby="g-schemes" className={GURU_PANEL}>
            <h2 id="g-schemes" className="font-heading text-xl font-semibold tracking-tight text-foreground">Offers and schemes</h2>
            {schemes.length ? <div className="mt-2"><SchemeList schemes={schemes} /></div> : <p className="mt-2 text-sm text-muted-foreground">No scheme is running now. New ones show here.</p>}
          </section>
        </div>
      </div>
    </>
  );
}
