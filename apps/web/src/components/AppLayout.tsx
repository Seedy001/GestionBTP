import {
  type LucideIcon,
  AlertTriangle,
  CalendarCheck,
  HardHat,
  Menu,
  Package,
  Wallet,
} from 'lucide-react';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet } from 'react-router';
import { useSession, useStalePending } from '../sync/hooks';
import { SyncIndicator } from './SyncIndicator';

const TABS: { to: string; key: string; icon: LucideIcon }[] = [
  { to: '/', key: 'nav.today', icon: CalendarCheck },
  { to: '/chantiers', key: 'nav.projects', icon: HardHat },
  { to: '/stock', key: 'nav.stock', icon: Package },
  { to: '/finances', key: 'nav.finances', icon: Wallet },
  { to: '/plus', key: 'nav.more', icon: Menu },
];

/**
 * Alerte : une saisie attend d'être envoyée depuis plus de 24 h.
 * Le téléphone garde tout, mais une journée non envoyée est perdue si le téléphone l'est.
 */
function StalePendingBanner() {
  const { t } = useTranslation();
  const { stale } = useStalePending();
  if (!stale) return null;
  return (
    <Link
      to="/plus"
      role="alert"
      data-testid="stale-pending"
      className="flex min-h-12 items-center gap-2 bg-warn px-4 py-2 text-base font-semibold text-white"
    >
      <AlertTriangle aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.5} />
      {t('sync.staleBanner')}
    </Link>
  );
}

/** Cadre commun : en-tête, indicateur de synchronisation, contenu, navigation du bas. */
export function AppLayout() {
  const { t } = useTranslation();
  const { company } = useSession();

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col bg-surface">
      <header className="sticky top-0 z-10 bg-ink text-white shadow-md">
        <div className="flex items-center gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <HardHat aria-hidden="true" className="size-6 shrink-0 text-signal" strokeWidth={2.5} />
          <p className="truncate text-lg font-bold">{company?.name ?? t('app.name')}</p>
        </div>
        <SyncIndicator />
        <StalePendingBanner />
      </header>

      <main className="flex-1 px-4 pt-4 pb-28">
        {/* Les écrans de gestion sont chargés à la demande. */}
        <Suspense fallback={<p className="text-base text-muted">{t('common.loading')}</p>}>
          <Outlet />
        </Suspense>
      </main>

      <nav
        aria-label={t('nav.label')}
        className="fixed inset-x-0 bottom-0 z-10 border-t-2 border-line bg-paper pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map(({ to, key, icon: TabIcon }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs font-semibold ${
                    isActive ? 'bg-ink text-signal' : 'text-ink-soft'
                  }`
                }
              >
                <TabIcon aria-hidden="true" className="size-6" strokeWidth={2.25} />
                {/* Icône toujours accompagnée de son texte. */}
                <span>{t(key)}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
