import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptField, encryptField } from '../src/lib/crypto';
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

const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

describe('authentification', () => {
  it('inscrit une entreprise, connecte le patron et renvoie son profil', async () => {
    const me = await http(ctx).get('/auth/me').set(bearer(owner)).expect(200);
    expect(me.body.user).toMatchObject({ role: 'owner', phone: owner.phone });
    expect(me.body.company.settings).toMatchObject({ currency: 'XOF', vatRate: 18 });
    expect(JSON.stringify(me.body)).not.toMatch(/password|hash/i);
  });

  it('stocke le mot de passe haché en argon2id, jamais en clair', async () => {
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
  });

  it('accepte le numéro saisi au format local', async () => {
    const local = owner.phone
      .replace('+221', '')
      .replace(/(\d{2})(\d{3})(\d{2})(\d{2})/, '$1 $2 $3 $4');
    await http(ctx)
      .post('/auth/login')
      .send({ phone: local, password: PASSWORD, deviceId: 'device-local-1' })
      .expect(200);
  });

  it('répond de la même façon pour un numéro inconnu et un mauvais mot de passe', async () => {
    const wrong = await http(ctx)
      .post('/auth/login')
      .send({ phone: owner.phone, password: 'mauvais-mot-de-passe', deviceId: 'device-x-1' })
      .expect(401);
    const unknown = await http(ctx)
      .post('/auth/login')
      .send({ phone: nextPhone(), password: PASSWORD, deviceId: 'device-x-1' })
      .expect(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe('invalid_credentials');
  });

  it('refuse une requête sans jeton ou avec un jeton falsifié', async () => {
    await http(ctx).get('/auth/me').expect(401);
    await http(ctx).get('/auth/me').set('Authorization', 'Bearer n.importe.quoi').expect(401);
    await http(ctx)
      .get('/auth/me')
      .set('Authorization', `Bearer ${owner.token.slice(0, -3)}abc`)
      .expect(401);
  });

  it('renouvelle le jeton d’accès, puis ferme la session à la déconnexion', async () => {
    const refreshed = await http(ctx)
      .post('/auth/refresh')
      .send({ refreshToken: owner.refreshToken, deviceId: owner.deviceId })
      .expect(200);
    await http(ctx)
      .get('/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200);

    await http(ctx).post('/auth/logout').send({ refreshToken: owner.refreshToken }).expect(204);
    await http(ctx)
      .post('/auth/refresh')
      .send({ refreshToken: owner.refreshToken, deviceId: owner.deviceId })
      .expect(401);
    // Le jeton d'accès encore « valide » ne passe plus : la session est fermée.
    await http(ctx).get('/auth/me').set(bearer(owner)).expect(401);
  });

  it('refuse un jeton de rafraîchissement présenté par un autre appareil', async () => {
    await http(ctx)
      .post('/auth/refresh')
      .send({ refreshToken: owner.refreshToken, deviceId: 'device-voleur-1' })
      .expect(401);
  });

  it('ne stocke que l’empreinte du jeton de rafraîchissement', async () => {
    const sessions = await ctx.prisma.refreshToken.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).not.toBe(owner.refreshToken);
    expect(sessions[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('rôles et gestion des comptes', () => {
  it('réserve la gestion des comptes au patron (le conducteur lit seulement la liste)', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    const manager = await addUser(ctx, owner, 'manager');
    await http(ctx).get('/users').set(bearer(foreman)).expect(403);
    const seen = await http(ctx).get('/users').set(bearer(manager)).expect(200);
    expect(seen.body.users).toHaveLength(3);
    for (const account of [foreman, manager]) {
      await http(ctx)
        .patch(`/users/${foreman.userId}`)
        .set(bearer(account))
        .send({ role: 'owner' })
        .expect(403);
      await http(ctx)
        .post('/users')
        .set(bearer(account))
        .send({ name: 'Intrus', phone: nextPhone(), password: PASSWORD, role: 'owner' })
        .expect(403);
    }
    const list = await http(ctx).get('/users').set(bearer(owner)).expect(200);
    expect(list.body.users).toHaveLength(3);
  });

  it('refuse un numéro déjà utilisé et un mot de passe trop court', async () => {
    await http(ctx)
      .post('/users')
      .set(bearer(owner))
      .send({ name: 'Doublon', phone: owner.phone, password: PASSWORD, role: 'foreman' })
      .expect(409);
    await http(ctx)
      .post('/users')
      .set(bearer(owner))
      .send({ name: 'Court', phone: nextPhone(), password: '1234', role: 'foreman' })
      .expect(400);
  });

  it('un changement de rôle s’applique immédiatement', async () => {
    const user = await addUser(ctx, owner, 'manager');
    await http(ctx)
      .patch(`/users/${user.userId}`)
      .set(bearer(owner))
      .send({ role: 'viewer' })
      .expect(200);
    // Même jeton d'accès, nouveau rôle : la synchronisation lui est maintenant refusée.
    await http(ctx).get('/sync/pull').set(bearer(user)).expect(403);
  });

  it('déconnexion à distance : coupe l’accès tout de suite et trace l’action', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    await http(ctx).get('/auth/me').set(bearer(foreman)).expect(200);

    const res = await http(ctx)
      .post(`/users/${foreman.userId}/revoke-sessions`)
      .set(bearer(owner))
      .expect(200);
    expect(res.body.revoked).toBe(1);

    await http(ctx).get('/auth/me').set(bearer(foreman)).expect(401);
    await http(ctx)
      .post('/auth/refresh')
      .send({ refreshToken: foreman.refreshToken, deviceId: foreman.deviceId })
      .expect(401);

    const trace = await ctx.prisma.auditLog.findFirst({
      where: { action: 'user.sessions_revoked' },
    });
    expect(trace).toMatchObject({ userId: owner.userId, entityId: foreman.userId });
  });

  it('un compte désactivé ne peut plus se connecter', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    await http(ctx)
      .patch(`/users/${foreman.userId}`)
      .set(bearer(owner))
      .send({ active: false })
      .expect(200);
    await http(ctx)
      .post('/auth/login')
      .send({ phone: foreman.phone, password: PASSWORD, deviceId: foreman.deviceId })
      .expect(401);
    await http(ctx).get('/auth/me').set(bearer(foreman)).expect(401);
  });

  it('le patron ne peut pas se retirer ses propres droits', async () => {
    await http(ctx)
      .patch(`/users/${owner.userId}`)
      .set(bearer(owner))
      .send({ role: 'foreman' })
      .expect(400);
  });
});

describe('isolation entre entreprises', () => {
  it('un patron ne voit ni ne modifie les comptes d’une autre entreprise', async () => {
    const other = await registerCompany(ctx, 'Concurrent BTP');
    const otherForeman = await addUser(ctx, other, 'foreman');

    const list = await http(ctx).get('/users').set(bearer(owner)).expect(200);
    expect(list.body.users.map((u: { id: string }) => u.id)).not.toContain(otherForeman.userId);

    await http(ctx)
      .patch(`/users/${otherForeman.userId}`)
      .set(bearer(owner))
      .send({ active: false })
      .expect(404);
    await http(ctx)
      .post(`/users/${otherForeman.userId}/revoke-sessions`)
      .set(bearer(owner))
      .expect(404);
    // Le compte visé est intact.
    await login(ctx, otherForeman.phone);
  });
});

describe('limitation du taux de requêtes', () => {
  it('bloque les tentatives de connexion répétées', async () => {
    const limited = await createTestApp({ loginRateLimit: 3 });
    try {
      const attempt = () =>
        http(limited)
          .post('/auth/login')
          .send({ phone: owner.phone, password: 'faux-mot-de-passe', deviceId: 'device-brute-1' });
      for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('rate_limited');
    } finally {
      await closeTestApp(limited);
    }
  });

  it('compte la connexion par numéro : un autre numéro derrière la même adresse IP passe', async () => {
    const colleague = await addUser(ctx, owner, 'foreman');
    const limited = await createTestApp({ loginRateLimit: 3 });
    try {
      for (let i = 0; i < 3; i++) {
        await http(limited)
          .post('/auth/login')
          .send({ phone: owner.phone, password: 'faux-mot-de-passe', deviceId: 'device-a' })
          .expect(401);
      }
      // Même numéro saisi autrement (format local) : toujours bloqué.
      const local = owner.phone.replace('+221', '');
      await http(limited)
        .post('/auth/login')
        .send({ phone: local, password: PASSWORD, deviceId: 'device-a' })
        .expect(429);
      // Collègue sur le même réseau (même adresse IP) : non bloqué.
      await http(limited)
        .post('/auth/login')
        .send({ phone: colleague.phone, password: PASSWORD, deviceId: 'device-b' })
        .expect(200);
    } finally {
      await closeTestApp(limited);
    }
  });

  it('limite le renouvellement de session par appareil, pas par adresse IP', async () => {
    const colleague = await addUser(ctx, owner, 'foreman');
    const limited = await createTestApp({ loginRateLimit: 3 });
    try {
      const refresh = (account: Account) =>
        http(limited)
          .post('/auth/refresh')
          .send({ refreshToken: account.refreshToken, deviceId: account.deviceId });
      for (let i = 0; i < 3; i++) expect((await refresh(owner)).status).toBe(200);
      expect((await refresh(owner)).status).toBe(429);
      expect((await refresh(colleague)).status).toBe(200);
    } finally {
      await closeTestApp(limited);
    }
  });
});

describe('entreprise supprimée', () => {
  it('le renouvellement de session et les jetons en cours sont refusés', async () => {
    await http(ctx).get('/auth/me').set(bearer(owner)).expect(200);
    await ctx.prisma.company.update({
      where: { id: owner.companyId },
      data: { deletedAt: new Date() },
    });

    const res = await http(ctx)
      .post('/auth/refresh')
      .send({ refreshToken: owner.refreshToken, deviceId: owner.deviceId });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('session_expired');
    await http(ctx).get('/auth/me').set(bearer(owner)).expect(401);
  });
});

describe('chiffrement des champs sensibles', () => {
  const key = Buffer.alloc(32, 9).toString('base64');

  it('chiffre et déchiffre un numéro de pièce d’identité', () => {
    const stored = encryptField('1 234 1990 01234', key);
    expect(stored).not.toContain('1990');
    expect(stored.startsWith('v1.')).toBe(true);
    expect(decryptField(stored, key)).toBe('1 234 1990 01234');
    // Deux chiffrements du même texte diffèrent (vecteur d'initialisation aléatoire).
    expect(encryptField('1 234 1990 01234', key)).not.toBe(stored);
  });

  it('détecte une donnée altérée ou une mauvaise clé', () => {
    const stored = encryptField('secret', key);
    const tampered = stored.slice(0, -2) + (stored.endsWith('AA') ? 'BB' : 'AA');
    expect(() => decryptField(tampered, key)).toThrow();
    expect(() => decryptField(stored, Buffer.alloc(32, 1).toString('base64'))).toThrow();
  });
});
