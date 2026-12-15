import { type PublicHoliday, formatDate, todayInDakar } from '@chantier/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert, TextField } from '../../components/form';
import { Button, Card, PageTitle } from '../../components/ui';
import { apiGet, apiSend, errorCode } from '../../lib/api';
import { useOnline } from '../../sync/hooks';

/**
 * Jours fériés de l'entreprise. Les dates fixes et celles du calendrier chrétien sont ajoutées
 * d'un appui ; les fêtes musulmanes (lune) sont saisies à la main chaque année.
 */
export function HolidaysPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const queryClient = useQueryClient();
  const [year, setYear] = useState(() => Number(todayInDakar().slice(0, 4)));
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const holidays = useQuery({
    queryKey: ['holidays', year],
    queryFn: () => apiGet<{ holidays: PublicHoliday[] }>(`/company/holidays?year=${year}`),
    enabled: online,
  });

  const onError = (error: unknown) =>
    setMessage({
      tone: 'danger',
      text: t(`holidays.errors.${errorCode(error)}`, {
        defaultValue: t('holidays.errors.unknown'),
      }),
    });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['holidays'] });

  const fill = useMutation({
    mutationFn: () => apiSend<{ added: number }>('POST', '/company/holidays/fill', { year }),
    onSuccess: (result) => {
      setMessage({ tone: 'ok', text: t('holidays.filled', { count: result.added }) });
      refresh();
    },
    onError,
  });
  const add = useMutation({
    mutationFn: () => apiSend('POST', '/company/holidays', { date, name: name.trim() }),
    onSuccess: () => {
      setMessage({ tone: 'ok', text: t('holidays.added') });
      setDate('');
      setName('');
      refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiSend('DELETE', `/company/holidays/${id}`),
    onSuccess: refresh,
    onError,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!date || name.trim().length < 2) {
      setMessage({ tone: 'danger', text: t('holidays.errors.validation') });
      return;
    }
    setMessage(null);
    add.mutate();
  };

  return (
    <>
      <Link to="/plus" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{t('holidays.title')}</PageTitle>
      {!online ? (
        <Alert tone="warn">{t('common.onlineOnly')}</Alert>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setYear((y) => y - 1)}
              aria-label={t('holidays.previousYear')}
              className="flex size-14 items-center justify-center"
            >
              <ChevronLeft aria-hidden="true" className="size-7" />
            </button>
            <p className="text-2xl font-extrabold">{year}</p>
            <button
              type="button"
              onClick={() => setYear((y) => y + 1)}
              aria-label={t('holidays.nextYear')}
              className="flex size-14 items-center justify-center"
            >
              <ChevronRight aria-hidden="true" className="size-7" />
            </button>
          </div>

          {message && <Alert tone={message.tone}>{message.text}</Alert>}

          <Card>
            {holidays.data?.holidays.length === 0 && (
              <p className="text-base text-muted">{t('holidays.empty')}</p>
            )}
            <ul className="divide-y-2 divide-line">
              {holidays.data?.holidays.map((h) => (
                <li key={h.id} className="flex min-h-14 items-center justify-between gap-3">
                  <span>
                    <span className="block text-base font-bold">{h.name}</span>
                    <span className="block text-sm text-ink-soft">{formatDate(h.date)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => remove.mutate(h.id)}
                    aria-label={t('holidays.remove', { name: h.name })}
                    className="flex size-12 items-center justify-center text-danger"
                  >
                    <Trash2 aria-hidden="true" className="size-6" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <Button
                variant="secondary"
                icon={CalendarPlus}
                disabled={fill.isPending}
                onClick={() => fill.mutate()}
              >
                {t('holidays.fill', { year })}
              </Button>
              <p className="mt-2 text-sm text-muted">{t('holidays.fillHelp')}</p>
            </div>
          </Card>

          <Card>
            <form onSubmit={submit} noValidate className="space-y-3">
              <h2 className="text-xl font-bold">{t('holidays.addTitle')}</h2>
              <TextField
                label={t('holidays.date')}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <TextField
                label={t('holidays.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                hint={t('holidays.nameHint')}
              />
              <Button type="submit" icon={Plus} disabled={add.isPending}>
                {t('holidays.add')}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </>
  );
}
