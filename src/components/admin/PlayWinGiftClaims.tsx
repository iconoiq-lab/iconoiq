import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Gift, Truck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge, type StatusTone } from '@/components/ui/status-badge';
import type { PlayGiftStatus } from '@/lib/playWin';
import { reviewGift, subscribeGiftClaims, type PlayGiftClaim } from '@/services/playWinService';

const STATE: Record<PlayGiftStatus, { label: string; tone: StatusTone }> = {
  unclaimed: { label: 'Not claimed', tone: 'neutral' },
  claimed: { label: 'Waiting for you', tone: 'warning' },
  approved: { label: 'Approved', tone: 'info' },
  shipped: { label: 'Shipped', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

const when = (ms: number) =>
  ms ? new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

function ClaimRow({ c }: { c: PlayGiftClaim }) {
  const [busy, setBusy] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const a = c.address;
  const open = c.status === 'claimed' || c.status === 'approved';

  const act = async (decision: 'approve' | 'shipped' | 'reject') => {
    if (decision === 'reject' && reason.trim().length < 3) {
      toast.error('Write a short reason for the customer.');
      return;
    }
    setBusy(decision);
    const r = await reviewGift(c.id, decision, decision === 'reject' ? reason.trim() : '');
    setBusy('');
    if (r.ok === true) {
      toast.success(decision === 'approve' ? 'Approved' : decision === 'shipped' ? 'Marked as shipped' : 'Rejected');
      setRejecting(false);
    } else toast.error((r as { error: string }).error);
  };

  return (
    <li className="rounded-card border border-foreground/[0.08] p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{c.label || 'Gift'}</p>
          <p className="text-xs text-muted-foreground">
            {c.orderNumber ? `${c.orderNumber} · ` : ''}
            {when(c.claimedAtMs)}
          </p>
        </div>
        <StatusBadge tone={STATE[c.status].tone} label={STATE[c.status].label} />
      </div>
      <address className="mt-2 text-sm not-italic leading-relaxed text-foreground">
        <span className="font-medium">{a.name}</span> · <a className="underline-offset-2 hover:underline" href={`tel:+91${a.phone}`}>{a.phone}</a>
        <br />
        {a.line1}
        {a.line2 ? `, ${a.line2}` : ''}
        <br />
        {a.city}, {a.state} {a.pincode}
      </address>
      {c.status === 'rejected' && c.reason && <p className="mt-2 text-xs text-muted-foreground">Reason: {c.reason}</p>}
      {open && !rejecting && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.status === 'claimed' && (
            <Button size="sm" onClick={() => void act('approve')} disabled={!!busy}>
              {busy === 'approve' ? <Spinner /> : <Check aria-hidden="true" />} Approve
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void act('shipped')} disabled={!!busy}>
            {busy === 'shipped' ? <Spinner /> : <Truck aria-hidden="true" />} Mark shipped
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRejecting(true)} disabled={!!busy}>
            <X aria-hidden="true" /> Reject
          </Button>
        </div>
      )}
      {open && rejecting && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Input
            aria-label="Reason for the customer"
            placeholder="Reason, shown to the customer"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            className="h-9"
          />
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" onClick={() => void act('reject')} disabled={!!busy}>
              {busy === 'reject' && <Spinner />} Reject
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)} disabled={!!busy}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Admin: real gifts (silver coins) won in Play & Win, with the address to send them to. */
export function GiftClaims() {
  const [rows, setRows] = useState<PlayGiftClaim[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => subscribeGiftClaims(setRows, () => setFailed(true)), []);
  const waiting = rows?.filter((r) => r.status === 'claimed').length || 0;

  return (
    <div className="mt-8 border-t border-border pt-6">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Gift aria-hidden="true" className="size-4 text-primary" /> Gift claims
        {waiting > 0 && <StatusBadge tone="warning" label={`${waiting} waiting`} />}
      </h3>
      <p className="mb-3 mt-1 text-xs text-muted-foreground">
        Winners of a real gift send their address here. Approve it, then mark it shipped once it is on its way; the customer sees each step under My prizes.
      </p>
      {failed ? (
        <p className="text-sm text-destructive">Could not load gift claims. Refresh the page.</p>
      ) : !rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <p className="rounded-card bg-muted/40 p-3 text-sm text-muted-foreground">No gift claims yet.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((c) => (
            <ClaimRow key={c.id} c={c} />
          ))}
        </ul>
      )}
    </div>
  );
}
