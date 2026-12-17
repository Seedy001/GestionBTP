import { LOGIN_LOCK_MINUTES, LOGIN_MAX_FAILURES } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/passwords';
import {
  type Account,
  type TestContext,
  PASSWORD,
  addUser,
  closeTestApp,
  createTestApp,
  http,
  login,
  nextPhone,
  nextUsername,
  registerCompany,
  resetDb,
} from './helpers';

let ctx: TestContext;
let owner: Account;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const tryLogin = (username: string, password: string, deviceId = 'appareil-essai-1') =>
  http(ctx).post('/auth/login').send({ username, password, deviceId });

describe('blocage après des mots de passe faux', () => {
  it(`bloque le compte ${LOGIN_LOCK_MINUTES} minutes au ${LOGIN_MAX_FAILURES}e essai faux`, async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    for (let i = 1; i < LOGIN_MAX_FAILURES; i++) {
      expect((await tryLogin(foreman.username, 'faux-mot-de-passe-1')).status).toBe(401);
    }
    const locked = await tryLogin(foreman.username, 'faux-mot-de-passe-1');
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('account_locked');

    // Même le bon mot de passe ne passe plus pendant le blocage.
    const still = await tryLogin(foreman.username, PASSWORD);
    expect(still.status).toBe(429);
    expect(still.body.error.code).toBe('account_locked');

    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: foreman.userId } });
    const minutes = (user.lockedUntil!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(LOGIN_LOCK_MINUTES - 1);
    expect(minutes).toBeLessThanOrEqual(LOGIN_LOCK_MINUTES);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'user.locked' } })).toBe(1);

    // Le patron voit le blocage dans la liste des comptes.
    const list = await http(ctx).get('/users').set(bearer(owner.token)).expect(200);
    const seen = list.body.users.find((u: { id: string }) => u.id === foreman.userId);
    expect(seen.lockedUntil).not.toBeNull();

    // Le téléphone déjà connecté continue de travailler (rien n'est coupé).
    await http(ctx).get('/sync/pull').set(bearer(foreman.token)).expect(200);
  });

  it('se lève tout seul à la fin du délai, et une bonne connexion remet le compteur à zéro', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    await ctx.prisma.user.update({
      where: { id: foreman.userId },
      data: { lockedUntil: new Date(Date.now() - 1000), failedLogins: 3 },
    });
    await login(ctx, foreman.username);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: foreman.userId } });
    expect(user.failedLogins).toBe(0);
    expect(user.lockedUntil).toBeNull();
  });

  it('le patron lève le blocage en donnant un nouveau mot de passe', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    await ctx.prisma.user.update({
      where: { id: foreman.userId },
      data: { lockedUntil: new Date(Date.now() + 600_000) },
    });
    await http(ctx)
      .patch(`/users/${foreman.userId}`)
      .set(bearer(owner.token))
      .send({ password: 'Nouveau-depart-42' })
      .expect(200);
    await login(ctx, foreman.username, 'Nouveau-depart-42');
  });

  it('ne compte rien pour un nom inconnu (pas de compte à bloquer)', async () => {
    for (let i = 0; i < LOGIN_MAX_FAILURES + 1; i++) {
      expect((await tryLogin('personne.inconnue', 'faux-mot-de-passe-1')).status).toBe(401);
    }
  });
});

describe('mot de passe hors de la règle (comptes plus anciens)', () => {
  async function weakForeman(): Promise<Account> {
    const foreman = await addUser(ctx, owner, 'foreman');
    // Mot de passe choisi avant l'étape 9 : 8 caractères, sans chiffre.
    await ctx.prisma.user.update({
      where: { id: foreman.userId },
      data: { passwordHash: await hashPassword('chantier') },
    });
    return foreman;
  }

  it('connecte, mais la session ne sert qu’à choisir un nouveau mot de passe', async () => {
    const foreman = await weakForeman();
    const res = await tryLogin(foreman.username, 'chantier').expect(200);
    expect(res.body.passwordChangeRequired).toBe(true);
    const token = res.body.accessToken as string;

    await http(ctx).get('/auth/me').set(bearer(token)).expect(200);
    const blocked = await http(ctx).get('/sync/pull').set(bearer(token)).expect(403);
    expect(blocked.body.error.code).toBe('password_change_required');

    // L'autre téléphone, connecté avant, n'est pas gêné : ses saisies hors ligne partent.
    await http(ctx).get('/sync/pull').set(bearer(foreman.token)).expect(200);

    // Le nouveau mot de passe doit suivre la règle.
    const weak = await http(ctx)
      .post('/auth/password/change')
      .set(bearer(token))
      .send({ currentPassword: 'chantier', password: 'chantier1' })
      .expect(400);
    expect(weak.body.error.code).toBe('password_too_short');
    await http(ctx)
      .post('/auth/password/change')
      .set(bearer(token))
      .send({ currentPassword: 'faux-faux-1', password: 'Beton-arme-2027' })
      .expect(400);

    await http(ctx)
      .post('/auth/password/change')
      .set(bearer(token))
      .send({ currentPassword: 'chantier', password: 'Beton-arme-2027' })
      .expect(200);
    // La même session devient normale.
    await http(ctx).get('/sync/pull').set(bearer(token)).expect(200);

    const again = await tryLogin(foreman.username, 'Beton-arme-2027', 'appareil-essai-2');
    expect(again.status).toBe(200);
    expect(again.body.passwordChangeRequired).toBeUndefined();
    expect(await ctx.prisma.auditLog.count({ where: { action: 'password.changed' } })).toBe(1);
  });

  it('un mot de passe sans majuscule, accepté avant, doit aussi être changé', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    // Suivait la première règle de l'étape 9 (lettres et chiffres), pas celle de la majuscule.
    await ctx.prisma.user.update({
      where: { id: foreman.userId },
      data: { passwordHash: await hashPassword('beton-arme-2027') },
    });
    const res = await tryLogin(foreman.username, 'beton-arme-2027').expect(200);
    expect(res.body.passwordChangeRequired).toBe(true);
    const token = res.body.accessToken as string;
    await http(ctx).get('/sync/pull').set(bearer(token)).expect(403);

    const noUppercase = await http(ctx)
      .post('/auth/password/change')
      .set(bearer(token))
      .send({ currentPassword: 'beton-arme-2027', password: 'mortier-joint-88' })
      .expect(400);
    expect(noUppercase.body.error.code).toBe('password_needs_uppercase');
    await http(ctx)
      .post('/auth/password/change')
      .set(bearer(token))
      .send({ currentPassword: 'beton-arme-2027', password: 'Mortier-joint-88' })
      .expect(200);
    await http(ctx).get('/sync/pull').set(bearer(token)).expect(200);
  });

  it('le renouvellement d’une session limitée la garde limitée', async () => {
    const foreman = await weakForeman();
    const res = await tryLogin(foreman.username, 'chantier').expect(200);
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;
    const refreshed = await http(ctx)
      .post('/auth/refresh')
      .set('Cookie', cookie)
      .send({ deviceId: 'appareil-essai-1' })
      .expect(200);
    expect(refreshed.body.passwordChangeRequired).toBe(true);
    await http(ctx).get('/sync/pull').set(bearer(refreshed.body.accessToken)).expect(403);
  });
});

describe('règle du mot de passe et nom d’utilisateur à la création', () => {
  const create = (body: Record<string, unknown>) =>
    http(ctx)
      .post('/users')
      .set(bearer(owner.token))
      .send({
        name: 'Moussa Diop',
        username: nextUsername('moussa'),
        phone: nextPhone(),
        password: PASSWORD,
        role: 'foreman',
        ...body,
      });

  it.each([
    ['court1', 'password_too_short'],
    ['seulementdeslettres', 'password_needs_letter_and_digit'],
    ['12345678901', 'password_needs_letter_and_digit'],
    ['chantier2026', 'password_needs_uppercase'],
    ['Azerty1234', 'password_too_common'],
  ])('refuse le mot de passe « %s » (%s)', async (password, code) => {
    const res = await create({ password }).expect(400);
    expect(res.body.error.code).toBe(code);
  });

  it('refuse un mot de passe qui contient le nom d’utilisateur ou le numéro', async () => {
    const named = await create({ username: 'moussa.diop', password: 'Moussa.Diop-99' }).expect(400);
    expect(named.body.error.code).toBe('password_contains_identity');
    const phone = nextPhone();
    const withPhone = await create({ phone, password: `Tel${phone.slice(-9)}` }).expect(400);
    expect(withPhone.body.error.code).toBe('password_contains_identity');
  });

  it('refuse un nom d’utilisateur qui ressemble à un numéro, accepte les majuscules', async () => {
    const digits = await create({ username: '771234567' }).expect(400);
    expect(digits.body.error.code).toBe('invalid_username');
    const res = await create({ username: 'Moussa.DIOP' }).expect(201);
    expect(res.body.user.username).toBe('moussa.diop');
  });

  it('le patron change un nom d’utilisateur, sans couper les sessions', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    await http(ctx)
      .patch(`/users/${foreman.userId}`)
      .set(bearer(owner.token))
      .send({ username: owner.username })
      .expect(409);
    await http(ctx)
      .patch(`/users/${foreman.userId}`)
      .set(bearer(owner.token))
      .send({ username: 'chef.thies' })
      .expect(200);
    await http(ctx).get('/sync/pull').set(bearer(foreman.token)).expect(200);
    await login(ctx, 'chef.thies');
  });
});
