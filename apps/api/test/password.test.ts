import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DisabledOtpSender, MemoryOtpSender } from '../src/lib/otp';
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
let sender: MemoryOtpSender;
let owner: Account;
let foreman: Account;

beforeAll(async () => {
  sender = new MemoryOtpSender();
  ctx = await createTestApp({ otpSender: sender });
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  sender.sent.length = 0;
  owner = await registerCompany(ctx);
  foreman = await addUser(ctx, owner, 'foreman');
});

const forgot = (phone: string, channel = 'whatsapp') =>
  http(ctx).post('/auth/password/forgot').send({ phone, channel });
const reset = (phone: string, code: string, password = 'nouveau-mot-de-passe') =>
  http(ctx).post('/auth/password/reset').send({ phone, code, password });

describe('mot de passe oublié', () => {
  it('envoie un code, change le mot de passe et ferme les anciennes sessions', async () => {
    await forgot(foreman.phone).expect(202);
    expect(sender.sent).toHaveLength(1);
    const { code, channel } = sender.sent[0]!;
    expect(code).toMatch(/^\d{6}$/);
    expect(channel).toBe('whatsapp');

    // Le code n'est stocké que sous forme d'empreinte.
    const stored = await ctx.prisma.passwordReset.findFirstOrThrow();
    expect(stored.codeHash).not.toContain(code);

    await reset(foreman.phone, code).expect(200);
    await login(ctx, foreman.phone, 'nouveau-mot-de-passe');
    await http(ctx)
      .post('/auth/login')
      .send({ phone: foreman.phone, password: PASSWORD, deviceId: `device-${Date.now()}` })
      .expect(401);
    // L'ancienne session ne se renouvelle plus.
    await http(ctx).post('/auth/refresh').send({ refreshToken: foreman.refreshToken, deviceId: foreman.deviceId }).expect(401);

    // Usage unique.
    await reset(foreman.phone, code, 'encore-un-autre').expect(400);

    const actions = (await ctx.prisma.auditLog.findMany({ where: { userId: foreman.userId } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['password.reset_requested', 'password.reset']));
    const logs = JSON.stringify(await ctx.prisma.auditLog.findMany());
    expect(logs).not.toContain(code);
  });

  it('répond pareil pour un numéro inconnu, sans rien envoyer', async () => {
    const res = await forgot(nextPhone()).expect(202);
    expect(res.body).toEqual({ sent: true, expiresInMinutes: 10 });
    expect(sender.sent).toHaveLength(0);
  });

  it('bloque le code après 5 essais faux', async () => {
    await forgot(foreman.phone, 'sms').expect(202);
    const { code } = sender.sent[0]!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      const res = await reset(foreman.phone, wrong).expect(400);
      expect(res.body.error.code).toBe('invalid_code');
    }
    const last = await reset(foreman.phone, wrong).expect(400);
    expect(last.body.error.code).toBe('too_many_attempts');
    // Même le bon code ne passe plus.
    await reset(foreman.phone, code).expect(400);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'password.reset_blocked' } })).toBe(
      1,
    );
  });

  it('n’envoie pas un second code dans la minute ; un nouveau code annule l’ancien', async () => {
    await forgot(foreman.phone).expect(202);
    await forgot(foreman.phone).expect(202);
    expect(sender.sent).toHaveLength(1);

    // Simule une minute écoulée.
    await ctx.prisma.passwordReset.updateMany({
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
    await forgot(foreman.phone).expect(202);
    expect(sender.sent).toHaveLength(2);
    await reset(foreman.phone, sender.sent[0]!.code).expect(400);
    await reset(foreman.phone, sender.sent[1]!.code).expect(200);
  });

  it('refuse un code expiré', async () => {
    await forgot(foreman.phone).expect(202);
    await ctx.prisma.passwordReset.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await reset(foreman.phone, sender.sent[0]!.code).expect(400);
  });

  it('ne fait rien pour un compte désactivé', async () => {
    await http(ctx)
      .patch(`/users/${foreman.userId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ active: false })
      .expect(200);
    await forgot(foreman.phone).expect(202);
    expect(sender.sent).toHaveLength(0);
  });
});

describe('sans fournisseur configuré', () => {
  it('répond « indisponible »', async () => {
    const other = await createTestApp({ otpSender: new DisabledOtpSender() });
    try {
      const res = await http(other)
        .post('/auth/password/forgot')
        .send({ phone: foreman.phone, channel: 'sms' });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('otp_unavailable');
    } finally {
      await closeTestApp(other);
    }
  });
});
