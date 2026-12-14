import { describe, expect, it } from 'vitest';
import {
  attendanceCreateSchema,
  attendancePatchSchema,
  formatDate,
  formatFcfa,
  mutationSchema,
  normalizePhone,
  phoneSchema,
  todayInDakar,
  uuidv7,
  uuidv7Timestamp,
} from './index';

describe('formatFcfa', () => {
  it('formate sans décimales, avec séparateur de milliers et suffixe FCFA', () => {
    expect(formatFcfa(1250000)).toBe('1 250 000 FCFA');
    expect(formatFcfa(0)).toBe('0 FCFA');
    expect(formatFcfa(999)).toBe('999 FCFA');
    expect(formatFcfa(1000)).toBe('1 000 FCFA');
  });

  it('arrondit à l’entier et gère les négatifs', () => {
    expect(formatFcfa(1500.6)).toBe('1 501 FCFA');
    expect(formatFcfa(-25000)).toBe('-25 000 FCFA');
  });
});

describe('dates', () => {
  it('affiche JJ/MM/AAAA sans décalage pour une date seule', () => {
    expect(formatDate('2026-11-11')).toBe('11/11/2026');
    expect(formatDate('2026-01-05')).toBe('05/01/2026');
  });

  it('convertit un horodatage dans le fuseau de Dakar (UTC+0)', () => {
    // 23h30 à Paris le 10 = 22h30 UTC le 10 : toujours le 10 à Dakar.
    expect(formatDate('2026-11-10T23:30:00+01:00')).toBe('10/11/2026');
    // 01h30 à Tokyo le 11 = 16h30 UTC le 10.
    expect(todayInDakar(new Date('2026-11-11T01:30:00+09:00'))).toBe('2026-11-10');
  });
});

describe('uuidv7', () => {
  it('produit des UUID v7 valides, uniques et ordonnés dans le temps', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(uuidv7Timestamp(a)).toBe(1_700_000_000_000);
    const many = new Set(Array.from({ length: 1000 }, () => uuidv7()));
    expect(many.size).toBe(1000);
  });
});

describe('téléphone', () => {
  it('ajoute l’indicatif du Sénégal aux numéros locaux', () => {
    expect(normalizePhone('77 123 45 67')).toBe('+221771234567');
    expect(normalizePhone('221771234567')).toBe('+221771234567');
    expect(normalizePhone('00221 77 123 45 67')).toBe('+221771234567');
    expect(normalizePhone('+33 6 12 34 56 78')).toBe('+33612345678');
  });

  it('refuse un numéro inexploitable', () => {
    expect(phoneSchema.safeParse('12').success).toBe(false);
    expect(phoneSchema.safeParse('bonjour').success).toBe(false);
  });
});

describe('schémas de synchronisation', () => {
  const base = {
    projectId: uuidv7(),
    workerId: uuidv7(),
    date: '2026-11-11',
    status: 'present',
  };

  it('accepte un pointage valide', () => {
    expect(attendanceCreateSchema.safeParse(base).success).toBe(true);
  });

  it('refuse les champs inconnus (le téléphone ne peut pas forcer companyId ou validatedAt)', () => {
    expect(attendanceCreateSchema.safeParse({ ...base, companyId: uuidv7() }).success).toBe(false);
    expect(attendancePatchSchema.safeParse({ validatedAt: null }).success).toBe(false);
  });

  it('refuse une date mal formée et une modification vide', () => {
    expect(attendanceCreateSchema.safeParse({ ...base, date: '11/11/2026' }).success).toBe(false);
    expect(attendancePatchSchema.safeParse({}).success).toBe(false);
  });

  it('interdit de changer l’ouvrier ou le jour d’un pointage existant', () => {
    expect(attendancePatchSchema.safeParse({ workerId: uuidv7() }).success).toBe(false);
    expect(attendancePatchSchema.safeParse({ status: 'absent' }).success).toBe(true);
  });

  it('valide l’enveloppe d’une mutation', () => {
    const ok = mutationSchema.safeParse({
      mutationId: uuidv7(),
      entity: 'attendance',
      op: 'create',
      entityId: uuidv7(),
      payload: base,
      baseSeq: null,
      clientTimestamp: new Date().toISOString(),
    });
    expect(ok.success).toBe(true);
    expect(mutationSchema.safeParse({ ...ok.data, entity: 'inconnue' }).success).toBe(false);
  });
});
