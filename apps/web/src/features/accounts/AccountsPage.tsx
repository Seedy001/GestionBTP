import {
  type Role,
  type UserSummary,
  ROLES,
  createUserRequestSchema,
  suggestUsername,
  usernameSchema,
} from '@chantier/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Download,
  Eraser,
  KeyRound,
  LogOut,
  Plus,
  AtSign,
  UserCheck,
  UserX,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, ConfirmDialog, PageTitle } from '../../components/ui';
import { apiGet, apiSend, errorCode } from '../../lib/api';
import { useOnline, useSession } from '../../sync/hooks';
import { isPasswordCode, passwordRuleError } from '../auth/passwordRule';
import { downloadPersonalData } from '../privacy/privacyApi';

/** Rôles proposés à la création d'un compte (le client « viewer » arrivera avec ses rapports, Phase 6). */
const ASSIGNABLE: Role[] = ROLES.filter((role) => role !== 'viewer');

type PendingAction =
  | { kind: 'toggle'; user: UserSummary }
  | { kind: 'revoke'; user: UserSummary }
  | { kind: 'password'; user: UserSummary }
  | { kind: 'username'; user: UserSummary }
  | { kind: 'erase'; user: UserSummary };

/** Comptes de l'entreprise : réservé au patron, en ligne uniquement. */
export function AccountsPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const { user: me } = useSession();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => apiGet<{ users: UserSummary[] }>('/users'),
    enabled: online,
  });

  const errorText = (error: unknown) => {
    const code = errorCode(error);
    if (isPasswordCode(code)) return t(`password.errors.${code}`);
    return t(`accounts.errors.${code}`, { defaultValue: t('accounts.errors.unknown') });
  };

  const closeDialog = () => {
    setPending(null);
    setNewPassword('');
    setNewUsername('');
    setDialogError(null);
  };

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiSend<{ user: UserSummary }>('PATCH', `/users/${id}`, body),
    onSuccess: () => {
      setMessage({ tone: 'ok', text: t('accounts.saved') });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });

  const revoke = useMutation({
    mutationFn: (id: string) =>
      apiSend<{ revoked: number }>('POST', `/users/${id}/revoke-sessions`),
    onSuccess: (result) =>
      setMessage({ tone: 'ok', text: t('accounts.revoked', { count: result.revoked }) }),
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });

  const erase = useMutation({
    mutationFn: (id: string) => apiSend('POST', `/privacy/users/${id}/erase`),
    onSuccess: () => {
      setMessage({ tone: 'ok', text: t('privacy.erased') });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error) => {
      const code = errorCode(error);
      setMessage({
        tone: 'danger',
        text: t(`privacy.errors.${code}`, { defaultValue: t('privacy.errors.unknown') }),
      });
    },
  });

  const exportAccount = async (account: UserSummary) => {
    setMessage(null);
    try {
      const name = await downloadPersonalData(
        `/privacy/users/${account.id}/export`,
        'donnees-compte.json',
      );
      setMessage({ tone: 'ok', text: t('privacy.downloaded', { name }) });
    } catch {
      setMessage({ tone: 'danger', text: t('privacy.exportError') });
    }
  };

  const confirm = () => {
    if (!pending) return;
    const { kind, user } = pending;
    if (kind === 'password') {
      const problem = passwordRuleError(t, newPassword, user);
      if (problem) {
        setDialogError(problem);
        return;
      }
    }
    if (kind === 'username') {
      if (!usernameSchema.safeParse(newUsername).success) {
        setDialogError(t('accounts.errors.invalid_username'));
        return;
      }
    }
    setPending(null);
    setDialogError(null);
    setMessage(null);
    if (kind === 'toggle') update.mutate({ id: user.id, body: { active: !user.active } });
    if (kind === 'revoke') revoke.mutate(user.id);
    if (kind === 'erase') erase.mutate(user.id);
    if (kind === 'password') {
      update.mutate({ id: user.id, body: { password: newPassword } });
      setNewPassword('');
    }
    if (kind === 'username') {
      update.mutate({ id: user.id, body: { username: newUsername } });
      setNewUsername('');
    }
  };

  return (
    <>
      <Link to="/plus" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{t('accounts.title')}</PageTitle>
      {!online ? (
        <Alert tone="warn">{t('common.onlineOnly')}</Alert>
      ) : (
        <div className="space-y-4">
          {message && <Alert tone={message.tone}>{message.text}</Alert>}
          {creating ? (
            <CreateUserForm
              onDone={(created) => {
                setCreating(false);
                if (created) {
                  setMessage({ tone: 'ok', text: t('accounts.created', { name: created.name }) });
                  void queryClient.invalidateQueries({ queryKey: ['users'] });
                }
              }}
            />
          ) : (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              {t('accounts.add')}
            </Button>
          )}

          {users.isPending && <p className="text-base text-muted">{t('common.loading')}</p>}
          {users.isError && <Alert>{errorText(users.error)}</Alert>}
          <ul className="space-y-3">
            {users.data?.users.map((account) => {
              const isMe = account.id === me?.id;
              return (
                <li key={account.id}>
                  <Card className={account.active ? '' : 'opacity-70'}>
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-xl font-bold">{account.name}</h2>
                      {!account.active && (
                        <span className="shrink-0 rounded-full bg-danger-soft px-3 py-1 text-sm font-bold text-danger">
                          {t('accounts.inactive')}
                        </span>
                      )}
                    </div>
                    <p className="text-base font-semibold">
                      {t('accounts.usernameLine', { username: account.username })}
                    </p>
                    <p className="text-base text-ink-soft">{account.phone}</p>
                    {account.lockedUntil && (
                      <Alert tone="warn">
                        {t('accounts.locked', {
                          time: new Date(account.lockedUntil).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          }),
                        })}
                      </Alert>
                    )}
                    <div className="mt-3">
                      <SelectField
                        label={t('accounts.role')}
                        value={account.role}
                        disabled={isMe || update.isPending}
                        hint={isMe ? t('accounts.selfHint') : undefined}
                        onChange={(e) => {
                          setMessage(null);
                          update.mutate({ id: account.id, body: { role: e.target.value } });
                        }}
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {t(`roles.${role}`)}
                          </option>
                        ))}
                      </SelectField>
                    </div>
                    <div className="mt-3 grid gap-2">
                      <Button
                        variant="secondary"
                        icon={KeyRound}
                        onClick={() => setPending({ kind: 'password', user: account })}
                      >
                        {t('accounts.setPassword')}
                      </Button>
                      <Button
                        variant="secondary"
                        icon={AtSign}
                        onClick={() => {
                          setNewUsername(account.username);
                          setPending({ kind: 'username', user: account });
                        }}
                      >
                        {t('accounts.setUsername')}
                      </Button>
                      <Button
                        variant="secondary"
                        icon={Download}
                        onClick={() => void exportAccount(account)}
                      >
                        {t('privacy.exportAccount')}
                      </Button>
                      {!isMe && (
                        <>
                          <Button
                            variant="secondary"
                            icon={LogOut}
                            onClick={() => setPending({ kind: 'revoke', user: account })}
                          >
                            {t('accounts.revoke')}
                          </Button>
                          <Button
                            variant="secondary"
                            icon={account.active ? UserX : UserCheck}
                            onClick={() => setPending({ kind: 'toggle', user: account })}
                          >
                            {account.active ? t('accounts.deactivate') : t('accounts.activate')}
                          </Button>
                          <Button
                            variant="secondary"
                            icon={Eraser}
                            onClick={() => setPending({ kind: 'erase', user: account })}
                          >
                            {t('privacy.eraseAccount')}
                          </Button>
                        </>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {pending?.kind === 'erase' && (
        <ConfirmDialog
          title={t('privacy.eraseAccountTitle', { name: pending.user.name })}
          confirmLabel={t('privacy.eraseAccount')}
          cancelLabel={t('common.cancel')}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
        >
          <p>{t('privacy.eraseAccountBody')}</p>
        </ConfirmDialog>
      )}

      {pending && pending.kind !== 'erase' && (
        <ConfirmDialog
          title={t(
            `accounts.confirm.${pending.kind}${pending.kind === 'toggle' && !pending.user.active ? 'On' : ''}`,
            {
              name: pending.user.name,
            },
          )}
          confirmLabel={t('common.confirm')}
          cancelLabel={t('common.cancel')}
          onConfirm={confirm}
          onCancel={closeDialog}
        >
          {pending.kind === 'password' ? (
            <TextField
              label={t('accounts.newPassword')}
              hint={t('accounts.passwordHint')}
              error={dialogError}
              type="text"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          ) : pending.kind === 'username' ? (
            <TextField
              label={t('accounts.username')}
              hint={t('accounts.usernameHint')}
              error={dialogError}
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
            />
          ) : (
            <p>{t(`accounts.confirmBody.${pending.kind}`)}</p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function CreateUserForm({ onDone }: { onDone: (created: UserSummary | null) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  /** `null` : le nom d'utilisateur suit le nom saisi ; sinon, la valeur choisie à la main. */
  const [username, setUsername] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const shownUsername = username ?? (name.trim() ? suggestUsername(name) : '');
  const [role, setRole] = useState<Role>('foreman');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: unknown) => apiSend<{ user: UserSummary }>('POST', '/users', body),
    onSuccess: (result) => onDone(result.user),
    onError: (err) => {
      const code = errorCode(err);
      setError(
        isPasswordCode(code)
          ? t(`password.errors.${code}`)
          : t(`accounts.errors.${code}`, { defaultValue: t('accounts.errors.unknown') }),
      );
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsed = createUserRequestSchema.safeParse({
      name,
      username: shownUsername,
      phone,
      role,
      password,
    });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      setError(
        field === 'password'
          ? passwordRuleError(t, password)
          : t(`accounts.errors.field_${String(field)}`, {
              defaultValue: t('accounts.errors.unknown'),
            }),
      );
      return;
    }
    const identityProblem = passwordRuleError(t, password, parsed.data);
    if (identityProblem) {
      setError(identityProblem);
      return;
    }
    create.mutate(parsed.data);
  };

  return (
    <Card>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <h2 className="text-xl font-bold">{t('accounts.add')}</h2>
        <fieldset disabled={create.isPending} className="space-y-4">
          <TextField
            label={t('accounts.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            label={t('accounts.username')}
            hint={t('accounts.usernameHint')}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={shownUsername}
            onChange={(e) => setUsername(e.target.value)}
          />
          <TextField
            label={t('accounts.phone')}
            hint={t('login.phoneHint')}
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <SelectField
            label={t('accounts.role')}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {ASSIGNABLE.map((option) => (
              <option key={option} value={option}>
                {t(`roles.${option}`)}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t('accounts.tempPassword')}
            hint={t('accounts.passwordHint')}
            type="text"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </fieldset>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={create.isPending}>
          {t('accounts.create')}
        </Button>
        <Button variant="secondary" onClick={() => onDone(null)}>
          {t('common.cancel')}
        </Button>
      </form>
    </Card>
  );
}
