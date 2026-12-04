import { useEffect, useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { checkGiftAddress, type PlayGiftAddress } from '@/lib/playWin';
import { getDefaultAddress } from '@/services/addressService';
import { claimGift } from '@/services/playWinService';

const EMPTY: PlayGiftAddress = { name: '', phone: '', line1: '', line2: '', city: '', state: '', pincode: '' };

const FIELDS: { key: keyof PlayGiftAddress; label: string; auto: string; mode?: 'tel' | 'numeric'; wide?: boolean; optional?: boolean }[] = [
  { key: 'name', label: 'Full name', auto: 'name', wide: true },
  { key: 'phone', label: 'Mobile number', auto: 'tel', mode: 'tel' },
  { key: 'pincode', label: 'PIN code', auto: 'postal-code', mode: 'numeric' },
  { key: 'line1', label: 'House, street', auto: 'address-line1', wide: true },
  { key: 'line2', label: 'Area, landmark', auto: 'address-line2', wide: true, optional: true },
  { key: 'city', label: 'City or town', auto: 'address-level2' },
  { key: 'state', label: 'State', auto: 'address-level1' },
];

/**
 * "Claim your gift": the winner of a real item (a silver coin) says where to
 * send it. Starts from the default saved address. The admins get a push and
 * approve it in Admin > Commerce settings > Play & Win.
 */
export function GiftClaimDialog({
  playId,
  label,
  open,
  onOpenChange,
  onClaimed,
}: {
  playId: string;
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClaimed?: () => void;
}) {
  const { user } = useAuth();
  const [form, setForm] = useState<PlayGiftAddress>(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    let live = true;
    getDefaultAddress(user.uid)
      .then((a) => {
        if (!live) return;
        setForm((f) =>
          f.name || f.line1
            ? f
            : a
              ? { name: a.fullName, phone: a.phoneNumber, line1: a.address, line2: a.locality, city: a.city, state: a.state, pincode: a.pinCode }
              : { ...EMPTY, name: user.displayName || '' },
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, user]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = checkGiftAddress(form);
    if (checked.ok !== true) {
      setError((checked as { error: string }).error);
      return;
    }
    setError('');
    setBusy(true);
    const r = await claimGift(playId, checked.address);
    setBusy(false);
    if (r.ok === true) {
      toast.success('Gift claimed', { description: 'We will check it and send your gift. You can follow it under My prizes.' });
      onOpenChange(false);
      onClaimed?.();
    } else setError((r as { error: string }).error);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <span className="mx-auto mb-1 flex size-11 items-center justify-center rounded-full bg-highlight-soft/40 text-primary sm:mx-0">
            <Gift aria-hidden="true" className="size-5" />
          </span>
          <DialogTitle>Claim your {label.toLowerCase()}</DialogTitle>
          <DialogDescription>Tell us where to send it. Delivery is free.</DialogDescription>
        </DialogHeader>
        <form id="gift-claim" onSubmit={submit} noValidate className="grid grid-cols-2 gap-3">
          {FIELDS.map((f) => (
            <div key={f.key} className={f.wide ? 'col-span-2' : 'col-span-2 sm:col-span-1'}>
              <Label htmlFor={`gc-${f.key}`} className="text-xs">
                {f.label}
                {f.optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
              </Label>
              <Input
                id={`gc-${f.key}`}
                value={form[f.key]}
                autoComplete={f.auto}
                inputMode={f.mode}
                maxLength={f.key === 'pincode' ? 6 : f.key === 'phone' ? 14 : 120}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                className="mt-1 h-11"
              />
            </div>
          ))}
        </form>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="submit" form="gift-claim" size="lg" className="w-full rounded-full" disabled={busy}>
            {busy && <Loader2 aria-hidden="true" className="animate-spin" />} Send my gift
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
