import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileText, Gift } from 'lucide-react';
import { toast } from 'sonner';
import { schemeText } from '@/components/guru/GuruDashboard';
import { PickList } from '@/components/guru/GuruForms';
import { GURU_PANEL, GuruTitle } from '@/components/guru/GuruLayout';
import { Row } from '@/components/guru/GuruRegistration';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { useCart } from '@/contexts/CartContext';
import { describeError } from '@/lib/errorMessage';
import { formatDate, formatINR, plural } from '@/lib/format';
import { guruSchemeGives, type GuruScheme } from '@/lib/guru';
import { rememberCouponCode, validateCoupon } from '@/services/couponService';
import { giveGuruKits, startGuruCourse, type GuruAcademy, type GuruBill, type GuruStudent } from '@/services/guruService';
import type { Product } from '@/services/productService';

const NO_SCHEME = 'none';
const has = (s: GuruStudent, productId: string) => s.courses.some((c) => c.productId === productId);

/** Section 3: course kits, only for registered students. */
export function GuruCourses({ academy, students, bills, schemes, kits }: { academy: GuruAcademy; students: GuruStudent[]; bills: GuruBill[]; schemes: GuruScheme[]; kits: Product[] }) {
  const navigate = useNavigate();
  const { items, addToCart, updateQuantity, removeFromCart } = useCart();
  const courseId = useId();
  const codeId = useId();
  const [productId, setProductId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [schemeId, setSchemeId] = useState(NO_SCHEME);
  const [code, setCode] = useState(academy.partnerCode);
  const [applied, setApplied] = useState(academy.partnerCode);
  const [discount, setDiscount] = useState<{ code: string; amount: number; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [give, setGive] = useState<GuruBill | null>(null);

  const registered = useMemo(() => students.filter((s) => s.registered), [students]);
  const kit = kits.find((k) => k.id === productId);
  const stock = kit?.inventory?.stock ?? 0;
  const free = productId ? registered.filter((s) => !has(s, productId)) : [];
  const chosen = free.filter((s) => picked.includes(s.id)).map((s) => s.id);
  const count = chosen.length;
  const subtotal = (kit?.price ?? 0) * count;
  // A scheme that needs more students than are ticked now does not count.
  const scheme = schemes.find((s) => s.id === schemeId && count >= s.buy) ?? null;
  const gives = guruSchemeGives(scheme, count);
  const need = count + gives.freeKits;
  const off = discount && discount.code === applied ? discount.amount : 0;
  const category = kit?.category ?? '';
  const subcategory = kit?.subcategory ?? '';

  // The same check the checkout makes, so the amount shown here is the amount asked there.
  useEffect(() => {
    if (!applied || !subtotal) return setDiscount(null);
    let live = true;
    validateCoupon(applied, subtotal, category ? [category] : [], academy.uid, subcategory ? [subcategory] : [])
      .then((r) => live && setDiscount({ code: applied, amount: r.valid ? r.discount ?? 0 : 0, reason: r.valid ? '' : r.reason || 'This code does not work.' }))
      .catch(() => live && setDiscount({ code: applied, amount: 0, reason: 'Could not check the code. Please try again.' }));
    return () => {
      live = false;
    };
  }, [applied, subtotal, category, subcategory, academy.uid]);

  const checkout = async () => {
    if (!kit) return;
    setBusy(true);
    setProblem('');
    try {
      await startGuruCourse(productId, chosen, scheme?.id ?? '');
      // The bag holds exactly this purchase: one kit per ticked student.
      for (const line of items) if (line.id !== productId) await removeFromCart(line.id);
      const ok = items.some((i) => i.id === productId)
        ? updateQuantity(productId, count)
        : addToCart({ id: productId, name: kit.name, price: kit.price, image: kit.media?.thumbnail || kit.media?.images?.[0] || '', category: kit.category || 'Products', stock }, count);
      if (!ok) return setBusy(false);
      if (off > 0) rememberCouponCode(applied);
      navigate('/checkout', { state: { from: 'guru' } });
    } catch (e) {
      setProblem(describeError(e));
      setBusy(false);
    }
  };

  const purchases = bills.filter((b) => b.type === 'course');

  return (
    <>
      <GuruTitle title="Course Purchase">Buy course kits for your registered students.</GuruTitle>
      {registered.length === 0 ? (
        <section className={GURU_PANEL}>
          <h2 className="font-heading text-xl font-semibold tracking-tight text-foreground">No registered students yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">Only registered students can get a course. Register your students first.</p>
          <Button asChild className="mt-4"><Link to="/guru/registration">Go to Student Registration</Link></Button>
        </section>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-6">
            <section aria-labelledby="gc-course" className={GURU_PANEL}>
              <h2 id="gc-course" className="font-heading text-xl font-semibold tracking-tight text-foreground">Course</h2>
              <Label htmlFor={courseId} className="mt-4 block">Choose the course</Label>
              <Select value={productId || undefined} onValueChange={(v) => { setProductId(v); setPicked([]); setProblem(''); }}>
                <SelectTrigger id={courseId} className="mt-1.5 text-left"><SelectValue placeholder="Select a course" /></SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)]">
                  {kits.map((k) => (
                    <SelectItem key={k.id} value={k.id!} disabled={(k.inventory?.stock ?? 0) <= 0}>
                      {k.name} · {formatINR(k.price)}{(k.inventory?.stock ?? 0) > 0 ? '' : ' · out of stock'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </section>

            {productId && (
              <section aria-labelledby="gc-students" className={GURU_PANEL}>
                <h2 id="gc-students" className="font-heading text-xl font-semibold tracking-tight text-foreground">Registered students</h2>
                {free.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">All your registered students already have this course.</p>
                ) : (
                  <div className="mt-3"><PickList students={free} picked={picked} onChange={setPicked} /></div>
                )}
              </section>
            )}

            {schemes.length > 0 && productId && (
              <section aria-labelledby="gc-schemes" className={GURU_PANEL}>
                <h2 id="gc-schemes" className="font-heading text-xl font-semibold tracking-tight text-foreground">Offers and schemes</h2>
                <RadioGroup value={scheme ? scheme.id : NO_SCHEME} onValueChange={setSchemeId} aria-labelledby="gc-schemes" className="mt-3 gap-0 divide-y divide-foreground/10 border-t border-foreground/10">
                  {schemes.map((s) => {
                    const short = s.buy - count;
                    return (
                      <label key={s.id} className={`flex min-h-14 items-center gap-3 py-3 ${short > 0 ? '' : 'cursor-pointer'}`}>
                        <RadioGroupItem value={s.id} disabled={short > 0} aria-label={s.name} />
                        <span className="min-w-0">
                          <span className="block break-words text-sm font-semibold text-foreground">{s.name}</span>
                          <span className="block break-words text-sm text-muted-foreground">{schemeText(s)}</span>
                          {short > 0 && <span className="block text-xs text-muted-foreground">Tick {short} more {short === 1 ? 'student' : 'students'} to use it.</span>}
                        </span>
                      </label>
                    );
                  })}
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 py-3 text-sm font-medium text-foreground"><RadioGroupItem value={NO_SCHEME} aria-label="No scheme" /> No scheme</label>
                </RadioGroup>
              </section>
            )}
          </div>

          <section aria-labelledby="gc-pay" className={`${GURU_PANEL} lg:sticky lg:top-6`}>
            <h2 id="gc-pay" className="font-heading text-xl font-semibold tracking-tight text-foreground">Your purchase</h2>
            <form className="mt-4" onSubmit={(e) => { e.preventDefault(); setApplied(code.trim().toUpperCase()); }}>
              <Label htmlFor={codeId}>Discount code</Label>
              <div className="mt-1.5 flex gap-2">
                <Input id={codeId} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={20} autoComplete="off" className="uppercase" />
                <Button type="submit" variant="outline" size="sm" className="h-11" disabled={code.trim().toUpperCase() === applied}>Apply</Button>
              </div>
              {discount?.reason && <p className="mt-1 text-xs text-destructive" role="alert">{discount.reason}</p>}
            </form>
            <dl className="mt-5 space-y-3" aria-live="polite">
              <Row label={`${plural(count, 'kit')}${kit ? ` × ${formatINR(kit.price)}` : ''}`}>{formatINR(subtotal)}</Row>
              {off > 0 && <Row label={`Discount (${applied})`}>−{formatINR(off)}</Row>}
              {gives.freeKits > 0 && <Row label={`Free with ${scheme!.name}`}>{plural(gives.freeKits, 'kit')}</Row>}
              {gives.gift && <Row label={`Gift with ${scheme!.name}`}>{gives.gift}</Row>}
              <Row label="After discount" strong>{formatINR(subtotal - off)}</Row>
            </dl>
            {gives.freeKits > 0 && <p className="mt-3 text-sm text-foreground">{count} {count === 1 ? 'kit' : 'kits'} billed, {gives.freeKits} free. After the payment you choose which students get the free kits.</p>}
            {count > 0 && need > stock && <Notice tone="warning" compact className="mt-4">Only {plural(stock, 'kit')} of this course in stock{gives.freeKits > 0 ? `; this purchase needs ${need}` : ''}.</Notice>}
            {problem && <Notice tone="danger" compact className="mt-4">{problem}</Notice>}
            <Button size="lg" className="mt-5 w-full" disabled={busy || count === 0 || need > stock} onClick={checkout}>
              {busy && <Spinner />} {!productId ? 'Choose a course' : count === 0 ? 'Tick students' : 'Continue to payment'}
            </Button>
            <p className="mt-3 text-center text-xs text-muted-foreground">Delivery address and charge come on the next page.</p>
          </section>
        </div>
      )}

      <section id="purchases" aria-labelledby="gc-bills" className={`${GURU_PANEL} mt-6 scroll-mt-6`}>
        <h2 id="gc-bills" className="font-heading text-xl font-semibold tracking-tight text-foreground">Purchases and bills</h2>
        {purchases.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Your course purchases and their bills show here.</p>}
        <ul className="mt-2 divide-y divide-foreground/10">
          {purchases.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
              <div className="min-w-0 flex-1 basis-64">
                <p className="break-words font-semibold text-foreground">{b.productName}</p>
                <p className="text-sm text-foreground">{plural(b.paidKits, 'kit')} billed{b.freeKits > 0 && `, ${b.freeKits} free`}{b.gift && `, gift: ${b.gift}`}{b.scheme && <span className="text-muted-foreground"> · {b.scheme}</span>}</p>
                <p className="text-xs tabular-nums text-muted-foreground">{b.no} · {formatDate(new Date(b.createdAtMs))}</p>
              </div>
              <p className="text-lg font-semibold tabular-nums text-foreground">{formatINR(b.total)}</p>
              <div className="flex flex-wrap gap-2">
                {b.cancelled ? <StatusBadge tone="neutral" label="Cancelled" /> : b.kitsToGive > 0 && <Button size="sm" onClick={() => setGive(b)}><Gift aria-hidden="true" /> Give {plural(b.kitsToGive, 'free kit')}</Button>}
                <Button asChild size="sm" variant="outline"><Link to={`/guru/bill/${b.id}`}><FileText aria-hidden="true" /> Bill</Link></Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {give && <GiveDialog bill={give} students={registered.filter((s) => !has(s, give.productId))} onClose={() => setGive(null)} />}
    </>
  );
}

function GiveDialog({ bill, students, onClose }: { bill: GuruBill; students: GuruStudent[]; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async () => {
    setBusy(true);
    setProblem('');
    try {
      await giveGuruKits(bill.id, picked);
      toast.success(`${plural(picked.length, 'free kit')} given`);
      onClose();
    } catch (e) {
      setProblem(describeError(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Give free kits</DialogTitle>
          <DialogDescription>{bill.productName}: choose up to {plural(bill.kitsToGive, 'registered student')}. This cannot be changed later.</DialogDescription>
        </DialogHeader>
        {students.length ? <PickList students={students} picked={picked} onChange={setPicked} max={bill.kitsToGive} /> : <p className="text-sm text-muted-foreground">All your registered students already have this course. Enroll and register more students, then give the kits.</p>}
        {problem && <Notice tone="danger" compact>{problem}</Notice>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Later</Button>
          <Button onClick={save} disabled={busy || picked.length === 0}>{busy && <Spinner />} Give {picked.length ? plural(picked.length, 'kit') : 'kits'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
