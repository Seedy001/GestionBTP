import { type LucideIcon, CalendarCheck, HardHat, Menu, Package, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router';
import { useSession } from '../sync/hooks';
import { SyncIndicator } from './SyncIndicator';

const TABS: { to: string; key: string; icon: LucideIcon }[] = [
  { to: '/', key: 'nav.today', icon: CalendarCheck },
  { to: '/chantiers', key: 'nav.projects', icon: HardHat },
  { to: '/stock', key: 'nav.stock', icon: Package },
  { to: '/finances', key: 'nav.finances', icon: Wallet },
  { to: '/plus', key: 'nav.more', icon: Menu },
];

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
      </header>

      <main className="flex-1 px-4 pt-4 pb-28">
        <Outlet />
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
