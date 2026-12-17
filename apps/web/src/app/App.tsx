import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppLayout } from '../components/AppLayout';
import { AttendancePage } from '../features/attendance/AttendancePage';
import { LoginPage } from '../features/auth/LoginPage';
import { MorePage } from '../features/more/MorePage';
import { PrivacyGate } from '../features/privacy/PrivacyGate';
import { FinancesPage } from '../features/placeholder/ComingSoonPages';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { TodayPage } from '../features/today/TodayPage';
import { ValidationPage } from '../features/validation/ValidationPage';
import { useSession } from '../sync/hooks';
import { startAutoSync } from '../sync/runtime';

// Écrans de gestion (bureau) : chargés à la demande pour garder l'application légère sur le terrain.
const ProjectFormPage = lazy(() =>
  import('../features/projects/ProjectFormPage').then((m) => ({ default: m.ProjectFormPage })),
);
const WorkersPage = lazy(() =>
  import('../features/workers/WorkersPage').then((m) => ({ default: m.WorkersPage })),
);
const WorkerFormPage = lazy(() =>
  import('../features/workers/WorkerFormPage').then((m) => ({ default: m.WorkerFormPage })),
);
const PayrollPage = lazy(() =>
  import('../features/payroll/PayrollPage').then((m) => ({ default: m.PayrollPage })),
);
const CompanySettingsPage = lazy(() =>
  import('../features/company/CompanySettingsPage').then((m) => ({
    default: m.CompanySettingsPage,
  })),
);
const HolidaysPage = lazy(() =>
  import('../features/company/HolidaysPage').then((m) => ({ default: m.HolidaysPage })),
);
const PrivacyNoticePage = lazy(() =>
  import('../features/privacy/PrivacyNoticePage').then((m) => ({ default: m.PrivacyNoticePage })),
);
const AccountsPage = lazy(() =>
  import('../features/accounts/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const RejectionsPage = lazy(() =>
  import('../features/operations/RejectionsPage').then((m) => ({ default: m.RejectionsPage })),
);

// Écrans du chantier (étape 5) : précachés par l'application hors ligne comme le reste.
const JournalPage = lazy(() =>
  import('../features/site/JournalPage').then((m) => ({ default: m.JournalPage })),
);
const PhotosPage = lazy(() =>
  import('../features/site/PhotosPage').then((m) => ({ default: m.PhotosPage })),
);
const PunchListPage = lazy(() =>
  import('../features/site/PunchListPage').then((m) => ({ default: m.PunchListPage })),
);
const PlanningPage = lazy(() =>
  import('../features/site/PlanningPage').then((m) => ({ default: m.PlanningPage })),
);

// Stock et matériaux du chantier (étape 6).
const StockPage = lazy(() =>
  import('../features/stock/StockPage').then((m) => ({ default: m.StockPage })),
);
const MovementPage = lazy(() =>
  import('../features/stock/MovementPage').then((m) => ({ default: m.MovementPage })),
);
const RequestsPage = lazy(() =>
  import('../features/stock/RequestsPage').then((m) => ({ default: m.RequestsPage })),
);
const CatalogPage = lazy(() =>
  import('../features/stock/CatalogPage').then((m) => ({ default: m.CatalogPage })),
);

// Avancement et page du client (étape 7).
const ClientLinksPage = lazy(() =>
  import('../features/client/ClientLinksPage').then((m) => ({ default: m.ClientLinksPage })),
);
const ClientPage = lazy(() =>
  import('../features/client/ClientPage').then((m) => ({ default: m.ClientPage })),
);

/**
 * La page du client (lien « /suivi/… » envoyé par l'entreprise) s'ouvre sans compte : elle
 * * passe avant la connexion et ne démarre pas la synchronisation.
 */
export function App() {
  const { pathname } = useLocation();
  if (pathname.startsWith('/suivi/')) {
    return (
      <Suspense fallback={null}>
        <Routes>
          <Route path="/suivi/:token" element={<ClientPage />} />
        </Routes>
      </Suspense>
    );
  }
  return <StaffApp />;
}

function StaffApp() {
  const { status } = useSession();

  // La synchronisation automatique vit aussi longtemps que l'application.
  useEffect(() => startAutoSync(), []);

  // Session absente, expirée ou fermée à distance : écran de connexion.
  // Les données locales restent sur le téléphone et repartiront après reconnexion.
  if (status !== 'authenticated') return <LoginPage />;

  return (
    <PrivacyGate>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<TodayPage />} />
          <Route path="pointage" element={<AttendancePage />} />
          <Route path="validation" element={<ValidationPage />} />
          <Route path="journal" element={<JournalPage />} />
          <Route path="photos" element={<PhotosPage />} />
          <Route path="reserves" element={<PunchListPage />} />
          <Route path="planning" element={<PlanningPage />} />
          <Route path="suivi-client" element={<ClientLinksPage />} />
          <Route path="chantiers" element={<ProjectsPage />} />
          <Route path="chantiers/nouveau" element={<ProjectFormPage />} />
          <Route path="chantiers/:id" element={<ProjectFormPage />} />
          <Route path="ouvriers" element={<WorkersPage />} />
          <Route path="ouvriers/nouveau" element={<WorkerFormPage />} />
          <Route path="ouvriers/:id" element={<WorkerFormPage />} />
          <Route path="comptes" element={<AccountsPage />} />
          <Route path="paie" element={<PayrollPage />} />
          <Route path="entreprise" element={<CompanySettingsPage />} />
          <Route path="jours-feries" element={<HolidaysPage />} />
          <Route path="saisies-refusees" element={<RejectionsPage />} />
          <Route path="stock" element={<StockPage />} />
          <Route path="stock/demandes" element={<RequestsPage />} />
          <Route path="stock/catalogue" element={<CatalogPage />} />
          <Route path="stock/:kind" element={<MovementPage />} />
          <Route path="finances" element={<FinancesPage />} />
          <Route path="plus" element={<MorePage />} />
          <Route path="confidentialite" element={<PrivacyNoticePage kind="account" />} />
          <Route path="confidentialite/ouvriers" element={<PrivacyNoticePage kind="worker" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </PrivacyGate>
  );
}
