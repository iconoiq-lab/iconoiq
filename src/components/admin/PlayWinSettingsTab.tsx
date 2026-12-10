import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ExternalLink, Info, Plus, RefreshCw, RotateCw, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { FormSkeleton } from '@/components/skeletons';
import { describeError } from '@/lib/errorMessage';
import { formatINR } from '@/lib/format';
import {
  PLAY_GAMES,
  PLAY_MAX_PRIZES,
  normalisePlaySettings,
  playPrizeLabel,
  playTotalWeight,
  type PlayGame,
  type PlayPrize,
  type PlayWinSettings,
} from '@/lib/playWin';
import { GiftClaims } from '@/components/admin/PlayWinGiftClaims';
import { getPlaySettings, savePlaySettings } from '@/services/playWinService';

type Row = PlayPrize & { id: string };
type Form = Omit<PlayWinSettings, 'prizes'> & { rows: Row[] };

const GAME_NAMES: Record<PlayGame, { name: string; hint: string }> = {
  wheel: { name: 'Spin the wheel', hint: 'A prize wheel with the offers on it' },
  slot: { name: 'Lucky slots', hint: 'Three of the same product wins it' },
  scratch: { name: 'Scratch card', hint: 'Scratch off the foil to see the prize' },
};

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const toForm = (s: PlayWinSettings): Form => ({
  enabled: s.enabled,
  minOrder: s.minOrder,
  playDays: s.playDays,
  freePerDay: s.freePerDay,
  games: { ...s.games },
  noWinWeight: s.noWinWeight,
  rows: s.prizes.map((p) => ({ id: newId(), ...p })),
});
const toSettings = (f: Form): PlayWinSettings => ({
  enabled: f.enabled,
  minOrder: f.minOrder,
  playDays: f.playDays,
  freePerDay: f.freePerDay,
  games: { ...f.games },
  noWinWeight: f.noWinWeight,
  prizes: f.rows.map(({ id: _id, ...p }) => p),
});

const fmtPct = (share: number) => {
  const n = Math.round(share * 1000) / 10;
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
};

function ChanceBar({ share }: { share: number }) {
  return (
    <div className="flex items-center gap-2">
      <div aria-hidden="true" className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-foreground/[0.08] sm:block">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(share * 100, 100)}%` }} />
      </div>
      <span className="w-12 text-right text-sm font-semibold tabular-nums text-foreground">{fmtPct(share)}</span>
    </div>
  );
}

function NumField({
  id,
  label,
  value,
  onChange,
  hint,
  min = 0,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  hint?: string;
  min?: number;
}) {
  return (
    <div>
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 h-10 tabular-nums"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && <p id={`${id}-hint`} className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Admin > Commerce settings > Play & Win: games after an order, and the offers they give. */
export function PlayWinSettingsTab() {
  // Set only by a successful read; a failed read never falls back to defaults (saving them would overwrite real settings).
  const [saved, setSaved] = useState<PlayWinSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    getPlaySettings()
      .then((s) => {
        if (!live) return;
        setSaved(s);
        setForm(toForm(s));
      })
      .catch((err) => {
        console.error(err);
        if (live) setLoadError(describeError(err));
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  const clean = useMemo(() => (form ? normalisePlaySettings(toSettings(form)) : null), [form]);

  if (!form && !loadError) {
    return (
      <div className="rounded-card border border-border bg-card p-4 sm:p-6">
        <FormSkeleton fields={5} label="Loading Play & Win settings" />
      </div>
    );
  }

  const header = (
    <div className="mb-5 flex items-start gap-3">
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-muted text-foreground/70">
        <RotateCw className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold text-foreground">Play &amp; Win</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          After a paid order the customer plays one free game and can win a discount code for the next order.
        </p>
      </div>
      {saved?.enabled ? <StatusBadge tone="success" label="Live" dot pulse /> : <StatusBadge tone="neutral" label="Off" dot />}
    </div>
  );

  if (!form || !clean) {
    return (
      <section className="rounded-card border border-border bg-card p-4 shadow-sm sm:p-6">
        {header}
        <Notice
          tone="danger"
          title="Could not load the Play & Win settings"
          className="mb-5"
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw aria-hidden="true" /> Retry
            </Button>
          }
        >
          <p>{loadError}</p>
          <p className="mt-1">Saving stays off until they load, so the current settings cannot be overwritten.</p>
        </Notice>
        <Button disabled>
          <Save aria-hidden="true" /> Save Play &amp; Win
        </Button>
      </section>
    );
  }

  const total = playTotalWeight(clean);
  const share = (weight: number) => (total > 0 ? Math.min(1000, Math.max(0, Math.floor(weight))) / total : 0);
  const winShare = total > 0 ? 1 - clean.noWinWeight / total : 0;
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const update = (id: string, patch: Partial<Row>) =>
    setForm((f) => (f ? { ...f, rows: f.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : f));
  const noGame = !PLAY_GAMES.some((g) => form.games[g]);

  const save = async () => {
    const before = form;
    setSaving(true);
    try {
      const next = normalisePlaySettings(toSettings(before));
      await savePlaySettings(next);
      const adjusted = JSON.stringify(next) !== JSON.stringify(toSettings(before));
      setSaved(next);
      setForm((current) => (current === before ? toForm(next) : current));
      toast.success('Play & Win saved', adjusted ? { description: 'Values outside the allowed range were adjusted to fit.' } : undefined);
    } catch (err) {
      console.error(err);
      toast.error('Could not save Play & Win', { description: describeError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-card border border-border bg-card p-4 shadow-sm sm:p-6">
      {header}

      <div className="mb-5 flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="pw-on" className="text-sm font-medium text-foreground">Play &amp; Win on</Label>
          <p id="pw-on-hint" className="text-xs text-muted-foreground">
            Only orders placed after it is turned on get a game. Codes already won keep working.
          </p>
        </div>
        <Switch id="pw-on" aria-describedby="pw-on-hint" checked={form.enabled} onCheckedChange={(v) => set({ enabled: v })} />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <NumField
          id="pw-free"
          label="Free games per day"
          value={form.freePerDay}
          onChange={(n) => set({ freePerDay: n })}
          hint="Every signed-in customer, every day (India time). 0 = only order games. Max 10."
        />
        <NumField
          id="pw-min"
          label="Minimum order (₹)"
          value={form.minOrder}
          onChange={(n) => set({ minOrder: n })}
          hint="Online paid orders at or above this get one bonus game. 0 = every paid order."
        />
        <NumField
          id="pw-days"
          label="Play within (days)"
          value={form.playDays}
          min={1}
          onChange={(n) => set({ playDays: n })}
          hint="Days after the order the game can still be played."
        />
      </div>

      <h3 className="mb-1 text-sm font-semibold text-foreground">Games</h3>
      <p className="mb-3 text-xs text-muted-foreground">The customer picks one. The wheel and scratch card draw from the prizes below; the slot machine gives a product.</p>
      <ul className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {PLAY_GAMES.map((g) => (
          <li key={g} className="flex items-center justify-between gap-3 rounded-card border border-border px-3 py-2.5">
            <div className="min-w-0">
              <Label htmlFor={`pw-game-${g}`} className="text-sm font-medium">{GAME_NAMES[g].name}</Label>
              <p className="text-[11px] text-muted-foreground">{GAME_NAMES[g].hint}</p>
            </div>
            <Switch
              id={`pw-game-${g}`}
              checked={form.games[g]}
              onCheckedChange={(v) => set({ games: { ...form.games, [g]: v } })}
            />
          </li>
        ))}
      </ul>
      {noGame && (
        <Notice tone="warning" className="mb-2">
          Turn on at least one game, otherwise customers have nothing to play.
        </Notice>
      )}

      {form.games.slot && (
        <>
          <h3 className="mb-1 mt-6 text-sm font-semibold text-foreground">Slot machine: product prizes</h3>
          <p className="mb-3 text-xs text-muted-foreground">
            The reels show your in-stock products. Three of the same product wins it; the winner claims it with an address and you approve it under Gift claims below.
          </p>
          <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumField id="pw-slot-win" label="Win chance (%)" value={form.slotWinPercent} onChange={(n) => set({ slotWinPercent: n })} hint="Of all slot games." />
            <NumField id="pw-slot-above" label="Costly from (₹)" value={form.slotCostlyAbove} onChange={(n) => set({ slotCostlyAbove: n })} />
            <NumField id="pw-slot-rare" label="Costly win (%)" value={form.slotCostlyPercent} onChange={(n) => set({ slotCostlyPercent: n })} hint="Of slot wins." />
            <NumField id="pw-slot-days" label="Days to claim" value={form.slotClaimDays} min={1} onChange={(n) => set({ slotClaimDays: n })} />
          </div>
        </>
      )}

      <h3 className="mb-1 mt-6 text-sm font-semibold text-foreground">Prizes</h3>
      <p className="mb-3 text-xs text-muted-foreground">
        Points go straight into the winner's Rewards wallet (Rewards must be on). Discount and gift-card prizes are one-time codes only the winner can use. A real gift (a silver coin) asks the winner for an address; you approve it under Gift claims below. A higher weight comes up more often.
      </p>
      <ul className="space-y-3">
        {form.rows.map((r, i) => {
          const shown = playPrizeLabel(r);
          return (
            <li key={r.id} className="rounded-card border border-foreground/[0.08] p-3">
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-foreground">
                  Prize {i + 1}: <span className="text-primary">{shown}</span>
                </p>
                <div className="flex items-center gap-2">
                  <ChanceBar share={share(r.weight)} />
                  <IconButton label={`Remove prize ${i + 1}`} size="sm" onClick={() => set({ rows: form.rows.filter((x) => x.id !== r.id) })}>
                    <Trash2 />
                  </IconButton>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <Label htmlFor={`pw-${r.id}-type`} className="text-xs">Type</Label>
                  <select
                    id={`pw-${r.id}-type`}
                    value={r.type}
                    onChange={(e) => update(r.id, { type: e.target.value as PlayPrize['type'] })}
                    className="mt-1 h-10 w-full rounded-control border border-input bg-background px-2 text-sm"
                  >
                    <option value="percent">% off</option>
                    <option value="flat">₹ off / gift</option>
                    <option value="points">Points</option>
                    <option value="gift">Real gift (silver coin)</option>
                  </select>
                </div>
                {r.type !== 'gift' && (
                  <NumField id={`pw-${r.id}-val`} label={r.type === 'percent' ? 'Percent off' : r.type === 'points' ? 'Points' : 'Rupees off'} value={r.value} min={1} onChange={(n) => update(r.id, { value: n })} />
                )}
                {r.type !== 'points' && r.type !== 'gift' && (
                  <NumField id={`pw-${r.id}-min`} label="Next order min (₹)" value={r.minOrder} onChange={(n) => update(r.id, { minOrder: n })} />
                )}
                {r.type === 'percent' ? (
                  <NumField id={`pw-${r.id}-cap`} label="Max discount (₹)" value={r.maxDiscount} onChange={(n) => update(r.id, { maxDiscount: n })} />
                ) : (
                  <div aria-hidden="true" className="hidden sm:block" />
                )}
                {r.type !== 'points' && (
                  <NumField id={`pw-${r.id}-days`} label={r.type === 'gift' ? 'Days to claim' : 'Code valid (days)'} value={r.validDays} min={1} onChange={(n) => update(r.id, { validDays: n })} />
                )}
                <NumField id={`pw-${r.id}-w`} label="Weight" value={r.weight} onChange={(n) => update(r.id, { weight: n })} />
                <div className="col-span-2">
                  <Label htmlFor={`pw-${r.id}-label`} className="text-xs">
                    Name on the wheel{r.type === 'gift' ? ' (e.g. SILVER COIN)' : ' (optional)'}
                  </Label>
                  <Input
                    id={`pw-${r.id}-label`}
                    value={r.label}
                    maxLength={14}
                    placeholder={shown}
                    onChange={(e) => update(r.id, { label: e.target.value })}
                    className="mt-1 h-10"
                  />
                </div>
              </div>
            </li>
          );
        })}
        <li className="flex items-center justify-between gap-3 rounded-card bg-muted/40 p-3">
          <p className="text-sm text-foreground">Better luck next time</p>
          <div className="flex items-center gap-3">
            <Input
              aria-label="Better luck next time, weight"
              type="number"
              inputMode="numeric"
              min={0}
              value={form.noWinWeight}
              onChange={(e) => set({ noWinWeight: Number(e.target.value) })}
              className="h-10 w-20 tabular-nums"
            />
            <ChanceBar share={share(form.noWinWeight)} />
          </div>
        </li>
      </ul>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={form.rows.length >= PLAY_MAX_PRIZES}
        onClick={() =>
          set({
            rows: [
              ...form.rows,
              { id: newId(), label: '', type: 'percent', value: 5, minOrder: 499, maxDiscount: 100, validDays: 30, weight: 10 },
            ],
          })
        }
      >
        <Plus aria-hidden="true" /> Add prize
      </Button>
      {form.rows.length >= PLAY_MAX_PRIZES && <p className="mt-1.5 text-xs text-muted-foreground">Up to {PLAY_MAX_PRIZES} prizes.</p>}

      <Notice tone="info" icon={Info} title="How it works" className="mt-6">
        <p>
          {clean.freePerDay > 0 ? `Every signed-in customer gets ${clean.freePerDay} free game${clean.freePerDay === 1 ? '' : 's'} a day; the next try shows "come back tomorrow". ` : ''}
          Every online paid order of {formatINR(clean.minOrder)} or more gives one bonus game, playable for {clean.playDays} days.
          About {fmtPct(winShare)} of games win. The prize is drawn on the server, and the code works only on the winner's
          account, once, before it expires. Won codes are not listed under Coupons.
        </p>
      </Notice>

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
        <Button variant="outline" asChild>
          <Link to="/play" target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden="true" /> Open the Play &amp; Win page
          </Link>
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <Spinner /> : <Save aria-hidden="true" />}
          Save Play &amp; Win
        </Button>
      </div>

      <GiftClaims />
    </section>
  );
}
