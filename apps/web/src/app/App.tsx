import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { AppLayout } from '../components/AppLayout';
import { AttendancePage } from '../features/attendance/AttendancePage';
import { LoginPage } from '../features/auth/LoginPage';
import { MorePage } from '../features/more/MorePage';
import { FinancesPage, StockPage } from '../features/placeholder/ComingSoonPages';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { TodayPage } from '../features/today/TodayPage';
import { ValidationPage } from '../features/validation/ValidationPage';
import { useSession } from '../sync/hooks';
import { startAutoSync } from '../sync/runtime';

export function App() {
  const { status } = useSession();

  // La synchronisation automatique vit aussi longtemps que l'application.
  useEffect(() => startAutoSync(), []);

  // Session absente, expirée ou fermée à distance : écran de connexion.
  // Les données locales restent sur le téléphone et repartiront après reconnexion.
  if (status !== 'authenticated') return <LoginPage />;

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<TodayPage />} />
        <Route path="pointage" element={<AttendancePage />} />
        <Route path="validation" element={<ValidationPage />} />
        <Route path="chantiers" element={<ProjectsPage />} />
        <Route path="stock" element={<StockPage />} />
        <Route path="finances" element={<FinancesPage />} />
        <Route path="plus" element={<MorePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
