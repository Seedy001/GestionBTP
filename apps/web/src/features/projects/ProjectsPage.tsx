import { ENTITY_DEFINITIONS, formatFcfa } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, HardHat, Pencil, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { setActiveProjectId, useActiveProject } from '../../lib/activeProject';
import { useSession } from '../../sync/hooks';
import { db } from '../../sync/runtime';

/** Liste des chantiers. Le patron et le conducteur de travaux les créent et les modifient. */
export function ProjectsPage() {
  const { t } = useTranslation();
  const { active } = useActiveProject();
  const { user } = useSession();
  const canEdit = ENTITY_DEFINITIONS.project.writeRoles.includes(user?.role ?? 'viewer');

  const projects = useLiveQuery(async () => {
    const [rows, lots, links] = await Promise.all([
      db.project.toArray(),
      db.lot.toArray(),
      db.projectWorker.toArray(),
    ]);
    const count = (items: { projectId: string; deletedAt: string | null }[], projectId: string) =>
      items.filter((item) => item.projectId === projectId && !item.deletedAt).length;
    return rows
      .filter((p) => !p.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((project) => ({
        project,
        lots: count(lots, project.id),
        workers: count(links, project.id),
      }));
  });

  if (projects === undefined) return null;

  return (
    <>
      <PageTitle>{t('projects.title')}</PageTitle>
      {canEdit && (
        <Link
          to="/chantiers/nouveau"
          className="mb-4 flex min-h-14 items-center justify-center gap-2 rounded-xl bg-ink px-5 text-lg font-bold text-white"
        >
          <Plus aria-hidden="true" className="size-6" strokeWidth={2.5} />
          {t('projects.add')}
        </Link>
      )}
      {projects.length === 0 ? (
        <EmptyState icon={HardHat} title={t('projects.emptyTitle')}>
          {canEdit ? t('projects.emptyBodyEdit') : t('projects.emptyBody')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {projects.map(({ project, lots, workers }) => {
            const isActive = project.id === active?.id;
            return (
              <li key={project.id}>
                <Card className={isActive ? 'border-ink' : ''}>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-xl font-bold">{project.name}</h2>
                    <span className="shrink-0 rounded-full bg-surface px-3 py-1 text-sm font-bold">
                      {t(`projects.status.${project.status ?? 'preparation'}`)}
                    </span>
                  </div>
                  {project.clientName && (
                    <p className="mt-1 text-base text-ink-soft">
                      {t('projects.client', { name: project.clientName })}
                    </p>
                  )}
                  {project.address && <p className="text-base text-muted">{project.address}</p>}
                  {/* Le montant n'existe pas dans la base locale du chef de chantier (masqué par le serveur). */}
                  {typeof project.contractAmount === 'number' && (
                    <p className="mt-2 text-lg font-bold">
                      {t('projects.contract', { amount: formatFcfa(project.contractAmount) })}
                    </p>
                  )}
                  <p className="mt-2 text-base font-semibold text-ink-soft">
                    {t('projects.lots', { count: lots })} ·{' '}
                    {t('projects.workers', { count: workers })}
                  </p>
                  <div className="mt-3 grid gap-2">
                    {canEdit && (
                      <Link
                        to={`/chantiers/${project.id}`}
                        className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-ink px-5 text-lg font-bold"
                      >
                        <Pencil aria-hidden="true" className="size-5" strokeWidth={2.5} />
                        {t('projects.edit')}
                      </Link>
                    )}
                    {isActive ? (
                      <p className="flex items-center gap-2 text-base font-bold text-ok">
                        <CheckCircle2 aria-hidden="true" className="size-5" strokeWidth={2.5} />
                        {t('projects.active')}
                      </p>
                    ) : (
                      <Button variant="secondary" onClick={() => setActiveProjectId(project.id)}>
                        {t('projects.setActive')}
                      </Button>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
