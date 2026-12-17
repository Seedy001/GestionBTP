import type { AuthResponse } from '@chantier/shared';
import { TransportError } from '@chantier/sync-client';
import { useMutation } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, TextField } from '../../components/form';
import { Button } from '../../components/ui';
import { session } from '../../sync/runtime';
import { ApiRequestError } from '../../sync/session';
import { isPasswordCode, passwordRuleError } from './passwordRule';

/**
 * Étape imposée juste après la connexion quand le mot de passe ne suit plus la règle.
 * La session n'est adoptée qu'une fois le nouveau mot de passe enregistré : rien d'autre n'est
 * possible avant. Les saisies déjà sur le téléphone restent en attente, rien n'est perdu.
 */
export function ChangePasswordStep({
  auth,
  currentPassword,
  onCancel,
}: {
  auth: AuthResponse;
  currentPassword: string;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => session.changePassword(auth, currentPassword, password),
    onSuccess: () => session.commit(auth),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = passwordRuleError(t, password, auth.user);
    setFieldError(problem);
    if (!problem) change.mutate();
  };

  let failure: string | null = null;
  if (change.error instanceof TransportError) failure = t('login.errors.network');
  else if (change.error instanceof ApiRequestError && isPasswordCode(change.error.code)) {
    failure = t(`password.errors.${change.error.code}`);
  } else if (change.error) failure = t('login.errors.unknown');

  return (
    <section aria-labelledby="change-title" className="space-y-4">
      <h2 id="change-title" className="text-2xl font-extrabold">
        {t('password.changeTitle')}
      </h2>
      <p className="text-base text-ink-soft">{t('password.changeIntro')}</p>
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField
          label={t('forgot.newPassword')}
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={t('password.rule')}
          error={fieldError}
        />
        <label className="flex min-h-12 items-center gap-3 text-base font-semibold">
          <input
            type="checkbox"
            className="size-6"
            checked={show}
            onChange={(e) => setShow(e.target.checked)}
          />
          {t('login.showPassword')}
        </label>
        {failure && <Alert>{failure}</Alert>}
        <Button type="submit" icon={KeyRound} disabled={change.isPending}>
          {t('password.changeSubmit')}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={change.isPending}>
          {t('common.cancel')}
        </Button>
      </form>
    </section>
  );
}
