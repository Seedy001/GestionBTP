import { formatFcfa } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, HardHat } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { setActiveProjectId, useActiveProject } from '../../lib/activeProject';
import { db } from '../../sync/runtime';

/** Liste des chantiers (lecture seule en Phase 0 ; création et modification en Phase 1). */
export function ProjectsPage() {
  const { t } = useTranslation();
  const { active } = useActiveProject();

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
      {projects.length === 0 ? (
        <EmptyState icon={HardHat} title={t('projects.emptyTitle')}>
          {t('projects.emptyBody')}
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
                  <div className="mt-3">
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
