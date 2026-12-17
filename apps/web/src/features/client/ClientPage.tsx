import {
  type ClientLotState,
  type ClientView,
  clientViewSchema,
  formatDate,
  formatQuantity,
} from '@chantier/shared';
import { useQuery } from '@tanstack/react-query';
import { FileDown, HardHat, ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { shareOrDownload } from '../../components/ExportButtons';
import { Alert } from '../../components/form';
import { Button, Card, EmptyState } from '../../components/ui';
import { UNIT_SYMBOLS } from '../site/progressData';

const API_URL: string = import.meta.env.VITE_API_URL ?? '/api';

const STATE_STYLES: Record<ClientLotState, string> = {
  upcoming: 'bg-surface text-ink-soft',
  in_progress: 'bg-warn-soft text-ink',
  done: 'bg-ok text-white',
};

class ClientPageError extends Error {
  constructor(readonly code: 'not_found' | 'offline' | 'unknown') {
    super(code);
  }
}

/** Appel public : pas de session, pas de cookie ; le jeton du lien suffit. */
async function publicFetch(path: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/public/client/${path}`, { credentials: 'omit' });
  } catch {
    throw new ClientPageError('offline');
  }
  if (response.status === 404 || response.status === 400) throw new ClientPageError('not_found');
  if (!response.ok) throw new ClientPageError('unknown');
  return response;
}

/** Photo chargée en mémoire (la politique de sécurité n'autorise que les images locales). */
function ClientPhoto({ token, id, caption }: { token: string; id: string; caption: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    publicFetch(`${token}/photos/${id}`)
      .then((response) => response.blob())
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, id]);
  return (
    <figure>
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl border-2 border-line bg-surface">
        {url ? (
          <img src={url} alt={caption} className="size-full object-cover" />
        ) : (
          <ImageOff aria-hidden={!failed} className="absolute inset-0 m-auto size-8 text-muted" />
        )}
      </div>
      {caption && <figcaption className="mt-1 text-sm text-ink-soft">{caption}</figcaption>}
    </figure>
  );
}

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div
      className="h-4 overflow-hidden rounded-full bg-surface"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-label={label}
    >
      <div className="h-full rounded-full bg-ok" style={{ width: `${Math.min(100, percent)}%` }} />
    </div>
  );
}

function View({ token, view }: { token: string; view: ClientView }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);

  const downloadPdf = async () => {
    setBusy(true);
    setPdfError(false);
    try {
      const response = await publicFetch(`${token}/pdf`);
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'avancement.pdf';
      const blob = await response.blob();
      await shareOrDownload(new File([blob], name, { type: 'application/pdf' }), view.project.name);
    } catch {
      setPdfError(true);
    } finally {
      setBusy(false);
    }
  };

  const { project } = view;
  return (
    <div className="space-y-4">
      <header>
        <p className="text-base font-bold text-ink-soft">{view.company.name}</p>
        <h1 className="text-2xl font-bold">{project.name}</h1>
        {project.clientName && (
          <p className="text-base text-ink-soft">
            {t('clientPage.client', { name: project.clientName })}
          </p>
        )}
        {project.address && <p className="text-base text-ink-soft">{project.address}</p>}
        {project.plannedStart && project.plannedEnd && (
          <p className="text-base text-ink-soft">
            {t('planning.dates', {
              start: formatDate(project.plannedStart),
              end: formatDate(project.plannedEnd),
            })}
          </p>
        )}
      </header>

      <Card>
        <h2 className="text-xl font-bold">
          {t('clientPage.overall', { percent: formatQuantity(view.percent) })}
        </h2>
        <div className="mt-2">
          <ProgressBar percent={view.percent} label={t('clientPage.overallLabel')} />
        </div>
        <p className="mt-2 text-sm text-muted">
          {view.lastValidatedDate
            ? t('clientPage.lastValidated', { date: formatDate(view.lastValidatedDate) })
            : t('clientPage.noneValidated')}
        </p>
      </Card>

      <section>
        <h2 className="mb-2 text-xl font-bold">{t('clientPage.lots')}</h2>
        <ul className="space-y-3">
          {view.lots.map((lot) => (
            <li key={lot.name}>
              <Card>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-lg font-bold">{lot.name}</h3>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${STATE_STYLES[lot.state]}`}
                  >
                    {t(`clientPage.states.${lot.state}`)}
                  </span>
                </div>
                <div className="mt-2">
                  <ProgressBar
                    percent={lot.percent}
                    label={t('planning.progressLabel', { name: lot.name })}
                  />
                </div>
                <p className="mt-1 text-base font-semibold">
                  {t('planning.percent', { percent: Math.round(lot.percent) })}
                  {lot.unit && lot.plannedQuantity !== null && lot.doneQuantity !== null && (
                    <>
                      {' · '}
                      {t('planning.quantityDone', {
                        done: formatQuantity(lot.doneQuantity),
                        planned: formatQuantity(lot.plannedQuantity),
                        unit: UNIT_SYMBOLS[lot.unit],
                      })}
                    </>
                  )}
                </p>
                <p className="text-sm text-ink-soft">
                  {lot.plannedStart && lot.plannedEnd
                    ? t('planning.dates', {
                        start: formatDate(lot.plannedStart),
                        end: formatDate(lot.plannedEnd),
                      })
                    : t('planning.noDates')}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {view.photos.length > 0 && (
        <section>
          <h2 className="mb-2 text-xl font-bold">{t('clientPage.photos')}</h2>
          <div className="grid grid-cols-2 gap-3">
            {view.photos.map((photo) => (
              <ClientPhoto
                key={photo.id}
                token={token}
                id={photo.id}
                caption={[photo.lotName, photo.caption].filter(Boolean).join(' : ')}
              />
            ))}
          </div>
        </section>
      )}

      <Button icon={FileDown} disabled={busy} onClick={() => void downloadPdf()}>
        {busy ? t('exports.preparing') : t('clientPage.pdf')}
      </Button>
      {pdfError && <Alert>{t('clientPage.pdfError')}</Alert>}
      <p className="text-sm text-muted">
        {t('clientPage.footer', { date: formatDate(view.generatedAt) })}
      </p>
    </div>
  );
}

/**
 * Page de lecture du client (étape 7), ouverte par le lien envoyé par l'entreprise : pas de
 * compte, pas de connexion. Avancement validé, planning et photos choisies ; aucun montant.
 */
export function ClientPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const query = useQuery({
    queryKey: ['client-page', token],
    queryFn: async () => clientViewSchema.parse(await (await publicFetch(token)).json()),
    retry: false,
  });

  useEffect(() => {
    document.title = query.data ? query.data.project.name : t('clientPage.title');
  }, [query.data, t]);

  const code = query.error instanceof ClientPageError ? query.error.code : 'unknown';
  return (
    <main className="mx-auto max-w-2xl p-4">
      {query.isPending && <p className="text-base text-muted">{t('common.loading')}</p>}
      {query.isError && (
        <EmptyState icon={HardHat} title={t(`clientPage.errors.${code}Title`)}>
          {t(`clientPage.errors.${code}`)}
        </EmptyState>
      )}
      {query.data && <View token={token} view={query.data} />}
    </main>
  );
}
