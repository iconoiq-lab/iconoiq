// ============================================
// PARTNER LOGIN (/partner/login): a partner signs in with their coupon code
// as user ID and the password the shop gave them (client ask 2026-12-08).
// ============================================

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { useAuth } from '@/contexts/AuthContext';
import { usePageMeta } from '@/hooks/usePageMeta';
import { cleanPartnerCode, partnerLoginEmail, PARTNER_CODE_RE } from '@/lib/partner';

export default function PartnerLogin() {
  usePageMeta({ title: 'Partner login', description: 'Sign in with your partner coupon code.', noindex: true });
  const navigate = useNavigate();
  const { login, user } = useAuth();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user && user.email?.endsWith('@partner.iconoiq.com')) navigate('/account/partner', { replace: true });
  }, [user, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = cleanPartnerCode(code);
    if (!PARTNER_CODE_RE.test(c)) return setError('Enter your coupon code (letters and numbers).');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    setError('');
    try {
      await login(partnerLoginEmail(c), password);
      navigate('/account/partner', { replace: true });
    } catch {
      setError('The coupon code or password is wrong. Ask the shop if you forgot your password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh tx-paper">
      <Header />
      <main className="mx-auto w-full max-w-sm px-4 py-12 sm:py-16">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">Partner login</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your coupon code is your user ID.</p>
        <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
          <div className="space-y-2">
            <Label htmlFor="pl-code">Coupon code</Label>
            <Input
              id="pl-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="e.g. RAVI15"
              className="uppercase tracking-[0.12em]"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pl-pass">Password</Label>
            <div className="relative">
              <Input
                id="pl-pass"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className="pr-11"
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
                aria-label={show ? 'Hide password' : 'Show password'}
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />} Sign in
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          Not a partner yet? <Link to="/dealer" className="font-medium text-primary underline-offset-4 hover:underline">See the partner programme</Link>
        </p>
      </main>
      <Footer />
    </div>
  );
}
