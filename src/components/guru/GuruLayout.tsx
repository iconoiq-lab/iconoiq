// ============================================
// GURU PORTAL shell: the academy's own page. Its name, the Guru and the user ID
// stay on the side; phones get the same four places as a bar at the bottom.
// ============================================

import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { BookOpen, IndianRupee, LayoutDashboard, LogOut, UserPlus, type LucideIcon } from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { BRAND } from '@/config/brand';
import { LOGO } from '@/config/logoSize';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';
import type { GuruAcademy } from '@/services/guruService';

export const GURU_PANEL = 'rounded-panel border border-foreground/10 tx-sheet p-5 sm:p-6';

const PLACES: Array<{ to: string; label: string; short: string; icon: LucideIcon; step?: number }> = [
  { to: '/guru', label: 'Dashboard', short: 'Home', icon: LayoutDashboard },
  { to: '/guru/enrollment', label: 'Student Enrollment', short: 'Enrollment', icon: UserPlus, step: 1 },
  { to: '/guru/registration', label: 'Student Registration', short: 'Registration', icon: IndianRupee, step: 2 },
  { to: '/guru/courses', label: 'Course Purchase', short: 'Courses', icon: BookOpen, step: 3 },
];

export function GuruLogo({ className }: { className?: string }) {
  const { resolvedTheme } = useTheme();
  return <img src={resolvedTheme === 'dark' ? '/white_logo.webp' : '/black_logo.webp'} alt={BRAND.name} width={LOGO.width} height={LOGO.height} className={cn('h-8 w-auto', className)} />;
}

export function GuruLayout({ academy, onSignOut, children }: { academy: GuruAcademy; onSignOut: () => void; children: ReactNode }) {
  return (
    <div className="min-h-dvh tx-paper lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="tx-sheet hidden border-r border-foreground/10 lg:block">
        <div className="sticky top-0 flex h-dvh flex-col overflow-y-auto p-5">
          <Link to="/" aria-label={`${BRAND.name} shop`} className="self-start"><GuruLogo /></Link>
          <div className="mt-8">
            <p className="break-words font-heading text-xl font-semibold leading-snug tracking-tight text-foreground">{academy.academy}</p>
            <p className="mt-1 break-words text-sm text-muted-foreground">Guru: {academy.name}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">ID: <span className="font-semibold tabular-nums text-foreground">{academy.loginId}</span></p>
          </div>
          <nav aria-label="Guru Portal" className="mt-8 space-y-1">
            {PLACES.map(({ to, label, icon: Icon, step }) => (
              <NavLink
                key={to}
                to={to}
                end
                className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-foreground transition-colors duration-hover hover:bg-muted aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {step && <span className="tabular-nums">{step}.</span>} {label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto flex items-center justify-between gap-2 pt-8">
            <Button variant="ghost" size="sm" onClick={onSignOut}><LogOut aria-hidden="true" /> Sign out</Button>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="tx-sheet flex items-center gap-3 border-b border-foreground/10 px-4 py-3 lg:hidden">
          <div className="min-w-0 flex-1">
            <p className="break-words font-heading text-lg font-semibold leading-tight tracking-tight text-foreground">{academy.academy}</p>
            <p className="break-words text-xs text-muted-foreground">Guru: {academy.name} · ID: <span className="font-semibold text-foreground">{academy.loginId}</span></p>
          </div>
          <ThemeToggle />
          <IconButton label="Sign out" onClick={onSignOut}><LogOut /></IconButton>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-4 pb-32 pt-6 outline-none sm:px-6 lg:px-8 lg:pb-16 lg:pt-10">{children}</main>
        <nav aria-label="Guru Portal" className="tx-sheet fixed inset-x-0 bottom-0 z-header grid grid-cols-4 border-t border-foreground/15 pb-[env(safe-area-inset-bottom)] lg:hidden">
          {PLACES.map(({ to, short, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end
              className="flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary"
            >
              <Icon aria-hidden="true" className="size-5" /> {short}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}

export function GuruTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-heading text-3xl font-semibold tracking-tight text-foreground [text-wrap:balance]">{title}</h1>
      {children && <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

/** A number after a heading, in the text font: the heading font's 0 reads as the letter O. */
export const Count = ({ n }: { n: number }) => <span className="ml-2 font-sans text-base font-medium tabular-nums text-muted-foreground">{n}</span>;
