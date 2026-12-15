import {
  type CompanyProfile,
  type CompanyUpdate,
  type PayrollRules,
  type SessionCompany,
  DEFAULT_PAYROLL_RULES,
  companyUpdateSchema,
} from '@chantier/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ImageUp, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, PageTitle } from '../../components/ui';
import { apiGet, apiSend, errorCode } from '../../lib/api';
import { useOnline } from '../../sync/hooks';
import { session } from '../../sync/runtime';
import { resizeLogo } from './logo';

/** Champs numériques de la grille, saisis comme du texte (virgule acceptée). */
const RATE_FIELDS = [
  'nightRate',
  'sundayRate',
  'sundayNightRate',
  'holidayRate',
  'holidayNightRate',
] as const;

interface BandDraft {
  upToHour: string;
  rate: string;
}

interface Draft {
  name: string;
  ninea: string;
  address: string;
  phone: string;
  logoDataUrl: string | null;
  hoursPerDay: string;
  payPeriodDays: string;
  weeklyThresholdHours: string;
  bands: BandDraft[];
  rates: Record<(typeof RATE_FIELDS)[number], string>;
  lateDeductionHours: string;
  smigHourly: string;
}

const str = (value: number | null) => (value === null ? '' : String(value).replace('.', ','));
const num = (value: string) => Number(value.trim().replace(',', '.'));

function rulesDraft(rules: PayrollRules) {
  return {
    weeklyThresholdHours: str(rules.weeklyThresholdHours),
    bands: rules.bands.map((b) => ({ upToHour: str(b.upToHour), rate: str(b.rate) })),
    rates: Object.fromEntries(RATE_FIELDS.map((f) => [f, str(rules[f])])) as Draft['rates'],
    lateDeductionHours: str(rules.lateDeductionHours),
    smigHourly: str(rules.smigHourly),
  };
}

function toDraft(company: CompanyProfile): Draft {
  return {
    name: company.name,
    ninea: company.ninea ?? '',
    address: company.address ?? '',
    phone: company.phone ?? '',
    logoDataUrl: company.logoDataUrl,
    hoursPerDay: str(company.settings.hoursPerDay),
    payPeriodDays: String(company.settings.payPeriodDays),
    ...rulesDraft({ ...DEFAULT_PAYROLL_RULES, ...company.settings.payroll }),
  };
}

/** Transforme la saisie en modification ; renvoie `null` si un nombre est illisible. */
export function draftToUpdate(draft: Draft): CompanyUpdate | null {
  const bands = draft.bands.map((b, index) => ({
    upToHour: index === draft.bands.length - 1 ? null : num(b.upToHour),
    rate: num(b.rate),
  }));
  const payroll: PayrollRules = {
    weeklyThresholdHours: num(draft.weeklyThresholdHours),
    bands,
    nightRate: num(draft.rates.nightRate),
    sundayRate: num(draft.rates.sundayRate),
    sundayNightRate: num(draft.rates.sundayNightRate),
    holidayRate: num(draft.rates.holidayRate),
    holidayNightRate: num(draft.rates.holidayNightRate),
    lateDeductionHours: num(draft.lateDeductionHours),
    smigHourly: num(draft.smigHourly),
  };
  const update: CompanyUpdate = {
    name: draft.name.trim(),
    ninea: draft.ninea.trim() || null,
    address: draft.address.trim() || null,
    phone: draft.phone.trim() || null,
    logoDataUrl: draft.logoDataUrl,
    hoursPerDay: num(draft.hoursPerDay),
    payPeriodDays: num(draft.payPeriodDays),
    payroll,
  };
  return companyUpdateSchema.safeParse(update).success ? update : null;
}

/** Fiche de l'entreprise (en-tête des documents) et grille de paie. Patron uniquement, en ligne. */
export function CompanySettingsPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const company = useQuery({
    queryKey: ['company'],
    queryFn: () => apiGet<{ company: CompanyProfile }>('/company'),
    enabled: online,
  });

  return (
    <>
      <Link to="/plus" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{t('company.title')}</PageTitle>
      {!online ? (
        <Alert tone="warn">{t('common.onlineOnly')}</Alert>
      ) : company.isError ? (
        <Alert>{t('company.errors.load')}</Alert>
      ) : company.data ? (
        <CompanyForm key={company.data.company.id} company={company.data.company} />
      ) : (
        <p className="text-base text-muted">{t('common.loading')}</p>
      )}
    </>
  );
}

function CompanyForm({ company }: { company: CompanyProfile }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => toDraft(company));
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setBand = (index: number, patch: Partial<BandDraft>) =>
    setDraft((d) => ({
      ...d,
      bands: d.bands.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    }));

  const save = useMutation({
    mutationFn: (update: CompanyUpdate) =>
      apiSend<{ company: CompanyProfile; session: SessionCompany }>('PATCH', '/company', update),
    onSuccess: (result) => {
      // Les écrans (paie, taux horaires, alertes SMIG) lisent les réglages de la session.
      session.updateCompany(result.session);
      setDraft(toDraft(result.company));
      setMessage({ tone: 'ok', text: t('company.saved') });
    },
    onError: (error) =>
      setMessage({
        tone: 'danger',
        text: t(`company.errors.${errorCode(error)}`, {
          defaultValue: t('company.errors.unknown'),
        }),
      }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const update = draftToUpdate(draft);
    if (!update) {
      setMessage({ tone: 'danger', text: t('company.errors.validation') });
      return;
    }
    setMessage(null);
    save.mutate(update);
  };

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    try {
      set('logoDataUrl', await resizeLogo(file));
      setMessage(null);
    } catch {
      setMessage({ tone: 'danger', text: t('company.errors.logo') });
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Card className="space-y-3">
        <h2 className="text-xl font-bold">{t('company.header')}</h2>
        <p className="text-sm text-muted">{t('company.headerHelp')}</p>
        <TextField
          label={t('company.name')}
          value={draft.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <TextField
          label={t('company.ninea')}
          value={draft.ninea}
          onChange={(e) => set('ninea', e.target.value)}
        />
        <TextField
          label={t('company.address')}
          value={draft.address}
          onChange={(e) => set('address', e.target.value)}
        />
        <TextField
          label={t('company.phone')}
          type="tel"
          value={draft.phone}
          onChange={(e) => set('phone', e.target.value)}
        />
        <div>
          <p className="text-base font-bold">{t('company.logo')}</p>
          {draft.logoDataUrl && (
            <img
              src={draft.logoDataUrl}
              alt={t('company.logoAlt')}
              className="mt-2 max-h-24 rounded-lg border-2 border-line bg-white p-2"
            />
          )}
          <label className="mt-2 flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-ink bg-paper px-5 text-lg font-bold has-focus-visible:outline-3">
            <ImageUp aria-hidden="true" className="size-6" />
            {draft.logoDataUrl ? t('company.logoChange') : t('company.logoAdd')}
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              onChange={(e) => void pickLogo(e.target.files?.[0])}
            />
          </label>
          {draft.logoDataUrl && (
            <button
              type="button"
              onClick={() => set('logoDataUrl', null)}
              className="mt-2 min-h-12 text-base font-bold text-danger"
            >
              {t('company.logoRemove')}
            </button>
          )}
        </div>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-xl font-bold">{t('company.work')}</h2>
        <TextField
          label={t('company.hoursPerDay')}
          inputMode="decimal"
          value={draft.hoursPerDay}
          onChange={(e) => set('hoursPerDay', e.target.value)}
          hint={t('company.hoursPerDayHint')}
        />
        <SelectField
          label={t('company.payPeriodDays')}
          value={draft.payPeriodDays}
          onChange={(e) => set('payPeriodDays', e.target.value)}
        >
          {['7', '14', '15', '30'].map((d) => (
            <option key={d} value={d}>
              {t(`company.periods.${d}`)}
            </option>
          ))}
          {!['7', '14', '15', '30'].includes(draft.payPeriodDays) && (
            <option value={draft.payPeriodDays}>
              {t('company.periods.custom', { count: Number(draft.payPeriodDays) })}
            </option>
          )}
        </SelectField>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-xl font-bold">{t('company.grid')}</h2>
        <Alert tone="warn">{t('company.gridWarning')}</Alert>
        <TextField
          label={t('company.weeklyThreshold')}
          inputMode="decimal"
          value={draft.weeklyThresholdHours}
          onChange={(e) => set('weeklyThresholdHours', e.target.value)}
          hint={t('company.weeklyThresholdHint')}
        />
        <fieldset className="space-y-3">
          <legend className="text-base font-bold">{t('company.bands')}</legend>
          {draft.bands.map((band, index) => {
            const last = index === draft.bands.length - 1;
            return (
              <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                {last ? (
                  <p className="pb-4 text-base font-semibold">{t('company.bandBeyond')}</p>
                ) : (
                  <TextField
                    label={t('company.bandUpTo')}
                    inputMode="numeric"
                    value={band.upToHour}
                    onChange={(e) => setBand(index, { upToHour: e.target.value })}
                  />
                )}
                <TextField
                  label={t('company.rate')}
                  inputMode="decimal"
                  value={band.rate}
                  onChange={(e) => setBand(index, { rate: e.target.value })}
                />
                <button
                  type="button"
                  disabled={draft.bands.length === 1}
                  onClick={() =>
                    setDraft((d) => ({ ...d, bands: d.bands.filter((_, i) => i !== index) }))
                  }
                  aria-label={t('company.bandRemove')}
                  className="flex size-14 items-center justify-center text-danger disabled:text-line"
                >
                  <Trash2 aria-hidden="true" className="size-6" />
                </button>
              </div>
            );
          })}
          {draft.bands.length < 5 && (
            <Button
              variant="secondary"
              icon={Plus}
              onClick={() =>
                setDraft((d) => ({ ...d, bands: [{ upToHour: '', rate: '' }, ...d.bands] }))
              }
            >
              {t('company.bandAdd')}
            </Button>
          )}
        </fieldset>
        {RATE_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`company.rates.${field}`)}
            inputMode="decimal"
            value={draft.rates[field]}
            onChange={(e) => set('rates', { ...draft.rates, [field]: e.target.value })}
          />
        ))}
        <TextField
          label={t('company.lateDeduction')}
          inputMode="decimal"
          value={draft.lateDeductionHours}
          onChange={(e) => set('lateDeductionHours', e.target.value)}
          hint={t('company.lateDeductionHint')}
        />
        <TextField
          label={t('company.smig')}
          inputMode="decimal"
          value={draft.smigHourly}
          onChange={(e) => set('smigHourly', e.target.value)}
          hint={t('company.smigHint')}
        />
        <Button
          variant="secondary"
          icon={RotateCcw}
          onClick={() => setDraft((d) => ({ ...d, ...rulesDraft(DEFAULT_PAYROLL_RULES) }))}
        >
          {t('company.resetGrid')}
        </Button>
      </Card>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" icon={Save} disabled={save.isPending}>
        {t('common.save')}
      </Button>
    </form>
  );
}
