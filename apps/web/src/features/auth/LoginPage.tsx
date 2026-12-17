import { type AuthResponse, canSync } from '@chantier/shared';
import { PendingDataError, TransportError } from '@chantier/sync-client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Eye, EyeOff, HardHat, LogIn } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { Button } from '../../components/ui';
import { useSession } from '../../sync/hooks';
import { session, syncClient } from '../../sync/runtime';
import { ApiRequestError } from '../../sync/session';

// Écran rarement utilisé : chargé seulement quand on en a besoin.
const ForgotPassword = lazy(() =>
  import('./ForgotPassword').then((m) => ({ default: m.ForgotPassword })),
);

const ChangePasswordStep = lazy(() =>
  import('./ChangePasswordStep').then((m) => ({ default: m.ChangePasswordStep })),
);

const formSchema = z.object({
  username: z.string().trim().min(1, 'required'),
  password: z.string().min(1, 'required'),
});
type FormInput = z.input<typeof formSchema>;
type FormOutput = z.output<typeof formSchema>;

/** Codes d'erreur ayant une traduction dédiée ; tout autre code affiche le message générique. */
const KNOWN_ERRORS = ['invalid_credentials', 'rate_limited', 'viewer_not_supported'];

/** Connexion vérifiée mais pas encore adoptée : il faut d'abord un mot de passe qui suit la règle. */
interface PasswordChange {
  auth: AuthResponse;
  currentPassword: string;
}

async function signIn({ username, password }: FormOutput): Promise<PasswordChange | null> {
  const deviceId = await syncClient.deviceId();
  const auth = await session.login(username, password, deviceId);

  // Le rôle client (lecture seule) passera par des liens de consultation, pas par l'application.
  if (!canSync(auth.user.role)) {
    await session.discard(auth);
    throw new ApiRequestError(403, 'viewer_not_supported');
  }
  try {
    // Rattache la base locale à ce compte ; refuse si un autre compte a des saisies non envoyées.
    await syncClient.bindUser(auth.user.id);
  } catch (error) {
    await session.discard(auth);
    throw error;
  }
  if (auth.passwordChangeRequired) return { auth, currentPassword: password };
  session.commit(auth);
  return null;
}

/** Minutes avant la fin du blocage, tirées du détail renvoyé par le serveur. */
function retryMinutes(error: ApiRequestError): number {
  const match = /retry_in_minutes:(\d+)/.exec(error.detail ?? '');
  return match ? Number(match[1]) : 15;
}

export function LoginPage() {
  const { t } = useTranslation();
  const { status } = useSession();
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset-done'>('login');
  const [passwordChange, setPasswordChange] = useState<PasswordChange | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormInput, unknown, FormOutput>({ resolver: zodResolver(formSchema) });
  const login = useMutation({ mutationFn: signIn, onSuccess: setPasswordChange });

  let failure: string | null = null;
  if (login.error instanceof PendingDataError) {
    failure = t('login.errors.pending_other_account', { count: login.error.pending });
  } else if (login.error instanceof TransportError) {
    failure = t('login.errors.network');
  } else if (login.error instanceof ApiRequestError && login.error.code === 'account_locked') {
    failure = t('login.errors.account_locked', { count: retryMinutes(login.error) });
  } else if (login.error instanceof ApiRequestError && KNOWN_ERRORS.includes(login.error.code)) {
    failure = t(`login.errors.${login.error.code}`);
  } else if (login.error) {
    failure = t('login.errors.unknown');
  }

  const fieldError = (code: string | undefined) => (code ? t('login.errors.required') : null);
  const inputClass =
    'mt-1 block min-h-14 w-full rounded-xl border-2 border-ink bg-paper px-4 text-lg font-semibold';

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-8">
      <div className="mb-8 text-center">
        <span className="inline-flex size-20 items-center justify-center rounded-3xl bg-ink">
          <HardHat aria-hidden="true" className="size-11 text-signal" strokeWidth={2.25} />
        </span>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight">{t('app.name')}</h1>
        <p className="mt-1 text-base text-muted">{t('app.tagline')}</p>
      </div>

      {status === 'expired' && (
        <p className="mb-4 rounded-xl bg-warn-soft p-4 text-base font-semibold text-warn">
          {t('login.expired')}
        </p>
      )}

      {passwordChange ? (
        <Suspense fallback={null}>
          <ChangePasswordStep
            auth={passwordChange.auth}
            currentPassword={passwordChange.currentPassword}
            onCancel={() => {
              void session.discard(passwordChange.auth);
              setPasswordChange(null);
              login.reset();
            }}
          />
        </Suspense>
      ) : mode === 'forgot' ? (
        <Suspense fallback={null}>
          <ForgotPassword onDone={() => setMode('reset-done')} onCancel={() => setMode('login')} />
        </Suspense>
      ) : (
        <form
          onSubmit={handleSubmit((values) => login.mutate(values))}
          noValidate
          className="space-y-4"
        >
          <div>
            <label htmlFor="username" className="text-base font-bold">
              {t('login.username')}
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby="username-hint"
              aria-invalid={!!errors.username}
              className={inputClass}
              {...register('username')}
            />
            <p id="username-hint" className="mt-1 text-sm text-muted">
              {fieldError(errors.username?.message) ?? t('login.usernameHint')}
            </p>
          </div>

          <div>
            <label htmlFor="password" className="text-base font-bold">
              {t('login.password')}
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                aria-invalid={!!errors.password}
                className={`${inputClass} pr-16`}
                {...register('password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={t(showPassword ? 'login.hidePassword' : 'login.showPassword')}
                aria-pressed={showPassword}
                className="absolute top-1 right-0 flex size-14 items-center justify-center text-ink-soft"
              >
                {showPassword ? (
                  <EyeOff aria-hidden="true" className="size-6" />
                ) : (
                  <Eye aria-hidden="true" className="size-6" />
                )}
              </button>
            </div>
            {errors.password && (
              <p className="mt-1 text-sm font-semibold text-danger">
                {fieldError(errors.password.message)}
              </p>
            )}
          </div>

          {failure && (
            <p
              role="alert"
              className="rounded-xl bg-danger-soft p-4 text-base font-semibold text-danger"
            >
              {failure}
            </p>
          )}

          {mode === 'reset-done' && (
            <p role="status" className="rounded-xl bg-ok-soft p-4 text-base font-semibold">
              {t('forgot.done')}
            </p>
          )}

          <Button type="submit" icon={LogIn} disabled={login.isPending}>
            {login.isPending ? t('login.submitting') : t('login.submit')}
          </Button>
          <button
            type="button"
            onClick={() => setMode('forgot')}
            className="block min-h-12 w-full text-center text-base font-bold text-ink-soft underline"
          >
            {t('login.forgot')}
          </button>
        </form>
      )}
    </main>
  );
}
