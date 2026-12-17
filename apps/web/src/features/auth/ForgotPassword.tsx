import { type OtpChannel, OTP_TTL_MINUTES } from '@chantier/shared';
import { TransportError } from '@chantier/sync-client';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, KeyRound, Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button } from '../../components/ui';
import { session } from '../../sync/runtime';
import { ApiRequestError } from '../../sync/session';
import { isPasswordCode, passwordRuleError } from './passwordRule';

/** Codes d'erreur traduits ; les autres affichent le message générique. */
const KNOWN = [
  'invalid_code',
  'too_many_attempts',
  'otp_unavailable',
  'rate_limited',
  'validation',
] as const;

function errorText(t: (key: string) => string, error: unknown): string {
  if (error instanceof TransportError) return t('forgot.errors.network');
  if (error instanceof ApiRequestError && (KNOWN as readonly string[]).includes(error.code)) {
    return t(`forgot.errors.${error.code}`);
  }
  if (error instanceof ApiRequestError && isPasswordCode(error.code)) {
    return t(`password.errors.${error.code}`);
  }
  return t('forgot.errors.unknown');
}

/**
 * Mot de passe oublié, en deux temps : demande d'un code (SMS ou WhatsApp), puis nouveau mot de
 * passe avec ce code. Le code part vers le numéro enregistré sur le compte. Le serveur répond
 * de la même façon que le nom d'utilisateur existe ou non.
 */
export function ForgotPassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [channel, setChannel] = useState<OtpChannel>('whatsapp');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: (value: string) => session.requestPasswordCode(value, channel),
    onSuccess: (_, value) => setSentTo(value),
  });
  const reset = useMutation({
    mutationFn: () => session.resetPassword(sentTo!, code, password),
    onSuccess: onDone,
  });

  const submitUsername = (event: FormEvent) => {
    event.preventDefault();
    const value = username.trim().toLowerCase();
    if (!value) {
      setFieldError(t('login.errors.required'));
      return;
    }
    setFieldError(null);
    request.mutate(value);
  };

  const submitReset = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setFieldError(t('forgot.errors.code_format'));
      return;
    }
    const problem = passwordRuleError(t, password, { username: sentTo });
    if (problem) {
      setFieldError(problem);
      return;
    }
    setFieldError(null);
    reset.mutate();
  };

  return (
    <section aria-labelledby="forgot-title" className="space-y-4">
      <button
        type="button"
        onClick={onCancel}
        className="inline-flex min-h-12 items-center gap-2 text-base font-bold text-ink-soft"
      >
        <ArrowLeft aria-hidden="true" className="size-5" strokeWidth={2.5} />
        {t('forgot.backToLogin')}
      </button>
      <h2 id="forgot-title" className="text-2xl font-extrabold">
        {t('forgot.title')}
      </h2>

      {sentTo === null ? (
        <form onSubmit={submitUsername} noValidate className="space-y-4">
          <p className="text-base text-ink-soft">{t('forgot.intro')}</p>
          <TextField
            label={t('login.username')}
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            hint={t('login.usernameHint')}
            error={fieldError}
          />
          <SelectField
            label={t('forgot.channel')}
            value={channel}
            onChange={(e) => setChannel(e.target.value as OtpChannel)}
          >
            <option value="whatsapp">{t('forgot.channels.whatsapp')}</option>
            <option value="sms">{t('forgot.channels.sms')}</option>
          </SelectField>
          {request.error && <Alert>{errorText(t, request.error)}</Alert>}
          <Button type="submit" icon={Send} disabled={request.isPending}>
            {t('forgot.send')}
          </Button>
        </form>
      ) : (
        <form onSubmit={submitReset} noValidate className="space-y-4">
          <Alert tone="ok">{t('forgot.sent', { minutes: OTP_TTL_MINUTES })}</Alert>
          <TextField
            label={t('forgot.code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <TextField
            label={t('forgot.newPassword')}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            hint={t('password.rule')}
          />
          {fieldError && <Alert>{fieldError}</Alert>}
          {reset.error && <Alert>{errorText(t, reset.error)}</Alert>}
          <Button type="submit" icon={KeyRound} disabled={reset.isPending}>
            {t('forgot.save')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setSentTo(null);
              setCode('');
              reset.reset();
            }}
          >
            {t('forgot.resend')}
          </Button>
        </form>
      )}
    </section>
  );
}
