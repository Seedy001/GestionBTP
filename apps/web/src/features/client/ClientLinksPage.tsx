import {
  type ClientLink,
  type ClientLinkCreated,
  canManageClientView,
  formatDate,
} from '@chantier/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Link2, Plus, Share2, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert, TextField } from '../../components/form';
import { Button, Card, ConfirmDialog, EmptyState, PageTitle } from '../../components/ui';
import { apiGet, apiSend, errorCode } from '../../lib/api';
import { useActiveProject } from '../../lib/activeProject';
import { useOnline, useSession } from '../../sync/hooks';

/** Adresse de la page du client pour un jeton (même site que l'application). */
export function clientPageUrl(token: string, origin = window.location.origin): string {
  return `${origin}/suivi/${token}`;
}

/** Le lien n'est montré qu'une fois : on le partage (WhatsApp) ou on le copie tout de suite. */
function NewLinkCard({ link, projectName }: { link: ClientLinkCreated; projectName: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = clientPageUrl(link.token);
  const text = t('clientLinks.shareText', { name: projectName });

  const share = async () => {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: projectName, text, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await copy();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Card className="border-ok">
      <h2 className="text-lg font-bold">{t('clientLinks.createdTitle', { label: link.label })}</h2>
      <p className="mt-1 text-base text-ink-soft">{t('clientLinks.createdHelp')}</p>
      <p className="mt-2 rounded-lg bg-surface p-2 font-mono text-sm break-all select-all">{url}</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Button icon={Share2} onClick={() => void share()}>
          {t('clientLinks.share')}
        </Button>
        <Button variant="secondary" icon={Copy} onClick={() => void copy()}>
          {copied ? t('clientLinks.copied') : t('clientLinks.copy')}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Liens de lecture du client (étape 7) : le bureau crée un lien par personne (maître
 * d'ouvrage, architecte…) et l'envoie. Le client voit l'avancement validé, le planning et les
 * photos choisies, sans montant et sans se connecter. Un lien se retire à tout moment.
 * En ligne uniquement.
 */
export function ClientLinksPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const { user } = useSession();
  const { active } = useActiveProject();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<ClientLinkCreated | null>(null);
  const [revoking, setRevoking] = useState<ClientLink | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const allowed = user ? canManageClientView(user.role) : false;
  const projectId = active?.id;
  const queryKey = ['client-links', projectId];

  const links = useQuery({
    queryKey,
    queryFn: () => apiGet<ClientLink[]>(`/client-links?projectId=${projectId}`),
    enabled: online && allowed && !!projectId,
  });

  const errorText = (error: unknown) =>
    t(`clientLinks.errors.${errorCode(error)}`, { defaultValue: t('clientLinks.errors.unknown') });

  const create = useMutation({
    mutationFn: (body: { projectId: string; label: string }) =>
      apiSend<ClientLinkCreated>('POST', '/client-links', body),
    onSuccess: (link) => {
      setCreated(link);
      setLabel('');
      setMessage(null);
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => apiSend('DELETE', `/client-links/${id}`),
    onSuccess: (_, id) => {
      if (created?.id === id) setCreated(null);
      setMessage({ tone: 'ok', text: t('clientLinks.revoked') });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });

  const labelInvalid = label.trim().length === 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!projectId || labelInvalid) return;
    create.mutate({ projectId, label: label.trim() });
  };

  const back = (
    <Link
      to="/planning"
      className="mb-3 inline-flex min-h-12 items-center gap-2 text-base font-bold"
    >
      <ArrowLeft aria-hidden="true" className="size-5" />
      {t('clientLinks.back')}
    </Link>
  );

  if (!allowed || !active) {
    return (
      <>
        {back}
        <PageTitle>{t('clientLinks.title')}</PageTitle>
        <EmptyState icon={Link2} title={t('clientLinks.unavailableTitle')}>
          {allowed ? t('today.noProjectBody') : t('clientLinks.restricted')}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      {back}
      <PageTitle aside={active.name}>{t('clientLinks.title')}</PageTitle>
      <p className="mb-4 text-base text-muted">{t('clientLinks.intro')}</p>

      {!online && <Alert tone="warn">{t('clientLinks.offline')}</Alert>}

      <div className="space-y-4">
        {created && <NewLinkCard link={created} projectName={active.name} />}

        <Card>
          <form onSubmit={submit} className="space-y-3">
            <TextField
              label={t('clientLinks.label')}
              hint={t('clientLinks.labelHelp')}
              value={label}
              maxLength={120}
              onChange={(event) => setLabel(event.target.value)}
            />
            <Button
              type="submit"
              icon={Plus}
              disabled={!online || labelInvalid || create.isPending}
            >
              {t('clientLinks.create')}
            </Button>
          </form>
        </Card>

        {message && <Alert tone={message.tone}>{message.text}</Alert>}

        {links.data && links.data.length > 0 && (
          <Card>
            <h2 className="text-xl font-bold">{t('clientLinks.listTitle')}</h2>
            <ul className="mt-2 divide-y-2 divide-line">
              {links.data.map((link) => (
                <li key={link.id} className="py-3">
                  <p className="text-lg font-bold">{link.label}</p>
                  <p className="text-sm text-ink-soft">
                    {t('clientLinks.createdOn', { date: formatDate(link.createdAt) })} ·{' '}
                    {link.lastViewedAt
                      ? t('clientLinks.lastViewed', { date: formatDate(link.lastViewedAt) })
                      : t('clientLinks.neverViewed')}
                  </p>
                  <Button
                    variant="secondary"
                    icon={Trash2}
                    className="mt-2"
                    disabled={!online || revoke.isPending}
                    onClick={() => setRevoking(link)}
                  >
                    {t('clientLinks.revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {links.data?.length === 0 && !created && (
          <p className="text-base text-muted">{t('clientLinks.empty')}</p>
        )}
        {links.isError && <Alert>{errorText(links.error)}</Alert>}
      </div>

      {revoking && (
        <ConfirmDialog
          title={t('clientLinks.revokeTitle', { label: revoking.label })}
          confirmLabel={t('clientLinks.revoke')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            revoke.mutate(revoking.id);
            setRevoking(null);
          }}
        >
          {t('clientLinks.revokeBody')}
        </ConfirmDialog>
      )}
    </>
  );
}
