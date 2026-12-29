// ============================================
// GURU PORTAL BILL (/guru/bill/:id): the bill of a registration payment or a
// course purchase, for the academy and the admin. Always dark on white, so the
// print and the screen look the same.
// ============================================

import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { PanelSkeleton } from '@/components/skeletons';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { BRAND } from '@/config/brand';
import { LOGO } from '@/config/logoSize';
import { useAuth } from '@/contexts/AuthContext';
import { useCustomerSupport } from '@/hooks/useCustomerSupport';
import { usePageMeta } from '@/hooks/usePageMeta';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, plural } from '@/lib/format';
import { orderLabel } from '@/lib/orderStatus';
import { subscribeGuruBill, type GuruBill as Bill } from '@/services/guruService';
import { amountInWords } from '@/services/invoiceService';

export default function GuruBill() {
  const { id = '' } = useParams();
  const { user, isAdmin, loading } = useAuth();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);
  const [error, setError] = useState('');
  // The browser offers the page title as the file name of the PDF.
  usePageMeta({ title: bill ? `Bill ${bill.no}` : 'Bill', description: 'Guru Portal bill', noindex: true });

  const uid = user?.uid;
  useEffect(() => {
    if (uid) return subscribeGuruBill(id, setBill, (e) => setError(describeError(e)));
  }, [id, uid]);

  const back = isAdmin ? '/admin/gurus?tab=purchases' : bill?.type === 'course' ? '/guru/courses' : '/guru/registration';
  return (
    <div className="min-h-dvh tx-paper print:min-h-0 print:bg-white print:[background-image:none]">
      <style>{'@media print { @page { size: A4; margin: 14mm; } html, body { background: #fff !important; } }'}</style>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-4 py-6 outline-none sm:py-10 print:max-w-none print:p-0">
        <div className="mb-5 flex items-center justify-between gap-3 print:hidden">
          <Button asChild variant="ghost" size="sm"><Link to={back}><ArrowLeft aria-hidden="true" /> Back</Link></Button>
          {bill && <Button size="sm" onClick={() => window.print()}><Printer aria-hidden="true" /> Print or save as PDF</Button>}
        </div>
        {!loading && !user ? (
          <Notice tone="info" title="Please sign in to see this bill" action={<Button asChild size="sm"><Link to="/guru">Guru Academy login</Link></Button>} />
        ) : error || bill === null ? (
          <Notice tone="danger" title="We couldn't open this bill">{error || 'This bill does not exist.'}</Notice>
        ) : !bill ? (
          <PanelSkeleton lines={8} label="Loading the bill" />
        ) : (
          <Paper bill={bill} />
        )}
      </main>
    </div>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <p className="text-xs text-neutral-600">{title}</p>
    <div className="mt-1 text-sm leading-relaxed">{children}</div>
  </div>
);

function Paper({ bill: b }: { bill: Bill }) {
  const support = useCustomerSupport();
  const course = b.type === 'course';
  const sums: Array<[string, string]> = [];
  if (b.discount || b.delivery || b.tax || b.rewards) sums.push(['Subtotal', formatINR(b.subtotal)]);
  if (b.discount) sums.push([`Discount${b.discountCode ? ` (${b.discountCode}, ${b.discountPercent}%)` : ''}`, `−${formatINR(b.discount)}`]);
  if (b.delivery) sums.push(['Delivery', formatINR(b.delivery)]);
  if (b.tax) sums.push([`Tax${b.taxPercent ? ` (${b.taxPercent}%)` : ''}`, formatINR(b.tax)]);
  if (b.rewards) sums.push(['Points and cashback used', `−${formatINR(b.rewards)}`]);
  const kitOf = (id: string) => (b.freeGiven.some((s) => s.id === id) ? 'Free kit' : 'Billed');
  const people = [...b.students, ...(course ? b.freeGiven : [])].sort((x, y) => x.no.localeCompare(y.no));

  return (
    <article className="rounded-card border border-neutral-300 bg-white p-5 text-neutral-900 [color-scheme:light] sm:p-10 print:rounded-none print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-neutral-300 pb-6">
        <div>
          <img src="/black_logo.png" alt={BRAND.name} width={LOGO.width} height={LOGO.height} className="h-12 w-auto" />
          <p className="mt-3 text-xs leading-relaxed text-neutral-600">
            {BRAND.addressLines.map((l) => <span key={l} className="block">{l}</span>)}
            {[support.phone, support.email].filter(Boolean).join(' · ')}
            {BRAND.gstin && <span className="block">GSTIN: {BRAND.gstin}</span>}
          </p>
        </div>
        <div className="sm:text-right">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{course ? 'Course purchase bill' : 'Registration bill'}</h1>
          <p className="mt-1 text-sm tabular-nums">Bill no. <strong>{b.no}</strong></p>
          <p className="text-sm tabular-nums">{formatDate(new Date(b.createdAtMs))}</p>
          <p className="mt-1 text-sm font-semibold">{b.cancelled ? 'CANCELLED' : 'PAID'}</p>
        </div>
      </header>

      <div className="grid gap-6 py-6 sm:grid-cols-2">
        <Block title="Billed to">
          <strong className="block text-base">{b.guru.academy}</strong>
          Guru: {b.guru.name}<br />
          {b.guru.city} · <span className="tabular-nums">{b.guru.phone}</span><br />
          User ID: <span className="tabular-nums">{b.guru.loginId}</span>
        </Block>
        <Block title="Payment">
          {course && b.orderNo && <span className="block tabular-nums">Order {orderLabel(b.orderNo)}</span>}
          <span className="block tabular-nums [overflow-wrap:anywhere]">Paid online{b.paymentId && `, ref. ${b.paymentId}`}</span>
        </Block>
      </div>

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-y border-neutral-300 text-left text-xs text-neutral-600">
            <th className="py-2 pr-2 font-medium">Item</th>
            <th className="px-2 py-2 text-right font-medium">Qty</th>
            <th className="px-2 py-2 text-right font-medium">Rate</th>
            <th className="py-2 pl-2 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {b.lines.map((l, i) => (
            <tr key={i} className="border-b border-neutral-200 align-top">
              <td className="py-3 pr-2 [overflow-wrap:anywhere]">{l.label}</td>
              <td className="px-2 py-3 text-right">{l.quantity}</td>
              <td className="whitespace-nowrap px-2 py-3 text-right">{formatINR(l.rate)}</td>
              <td className="whitespace-nowrap py-3 pl-2 text-right">{formatINR(l.amount)}</td>
            </tr>
          ))}
          {b.freeKits > 0 && !b.cancelled && (
            <tr className="border-b border-neutral-200 align-top">
              <td className="py-3 pr-2 [overflow-wrap:anywhere]">{b.productName} <strong>(free, {b.scheme})</strong></td>
              <td className="px-2 py-3 text-right">{b.freeKits}</td>
              <td className="px-2 py-3 text-right">Free</td>
              <td className="py-3 pl-2 text-right">{formatINR(0)}</td>
            </tr>
          )}
          {b.gift && (
            <tr className="border-b border-neutral-200 align-top">
              <td className="py-3 pr-2 [overflow-wrap:anywhere]" colSpan={3}>Gift: {b.gift} <strong>({b.scheme})</strong></td>
              <td className="py-3 pl-2 text-right">Free</td>
            </tr>
          )}
        </tbody>
      </table>

      <dl className="ml-auto mt-4 max-w-xs space-y-2 text-sm tabular-nums">
        {sums.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4"><dt className="text-neutral-600">{label}</dt><dd className="whitespace-nowrap">{value}</dd></div>
        ))}
        <div className="flex justify-between gap-4 border-t border-neutral-300 pt-2 text-lg font-semibold"><dt>Total paid</dt><dd className="whitespace-nowrap">{formatINR(b.total)}</dd></div>
      </dl>
      <p className="mt-3 text-sm sm:text-right">{amountInWords(b.total)}</p>
      {b.freeKits > 0 && !b.cancelled && (
        <p className="mt-6 border border-neutral-300 p-3 text-sm font-semibold">
          {plural(b.paidKits, 'product')} billed, {plural(b.freeKits, 'product')} you will get free. The free products are sent by {BRAND.name}.
        </p>
      )}

      <section className="mt-8">
        <h2 className="text-sm font-semibold">Students ({people.length})</h2>
        <table className="mt-2 w-full border-collapse text-sm">
          <thead>
            <tr className="border-y border-neutral-300 text-left text-xs text-neutral-600">
              <th className="py-2 pr-2 font-medium">Student ID</th>
              <th className="px-2 py-2 font-medium">Name</th>
              <th className="py-2 pl-2 text-right font-medium">{course ? 'Kit' : 'Status'}</th>
            </tr>
          </thead>
          <tbody>
            {people.map((s) => (
              <tr key={s.id} className="break-inside-avoid border-b border-neutral-200">
                <td className="py-2 pr-2 tabular-nums">{s.no}</td>
                <td className="px-2 py-2 [overflow-wrap:anywhere]">{s.name}</td>
                <td className="py-2 pl-2 text-right">{course ? kitOf(s.id) : 'Registered'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {b.kitsToGive > 0 && !b.cancelled && <p className="mt-2 text-xs text-neutral-600">{plural(b.kitsToGive, 'free kit')} not given to a student yet.</p>}
      </section>
      <p className="mt-8 text-xs text-neutral-600">Made by computer. No signature needed.</p>
    </article>
  );
}
