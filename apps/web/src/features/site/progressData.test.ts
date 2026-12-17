import type { LotRow, ProgressEntryRow } from '@chantier/shared';
import { describe, expect, it } from 'vitest';
import { pendingReadings, readingState, readingText } from './progressData';

const meta = {
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-17T10:00:00.000Z',
  deletedAt: null,
  createdBy: null,
  serverSeq: 1,
};
const lot = (overrides: Partial<LotRow> = {}): LotRow =>
  ({ ...meta, id: 'lot-1', projectId: 'p', name: 'Gros œuvre', ...overrides }) as LotRow;
const entry = (overrides: Partial<ProgressEntryRow> = {}): ProgressEntryRow =>
  ({
    ...meta,
    id: 'e-1',
    projectId: 'p',
    lotId: 'lot-1',
    date: '2026-12-16',
    percent: 40,
    ...overrides,
  }) as ProgressEntryRow;

describe('relevés d’avancement', () => {
  it('état : validé, à vérifier, en attente', () => {
    expect(readingState({ validatedAt: '2026-12-17T08:00:00.000Z' })).toBe('validated');
    expect(readingState({ needsReview: true, validatedAt: null })).toBe('review');
    expect(readingState({})).toBe('pending');
  });

  it('valeur lisible en quantité ou en %', () => {
    const tracked = lot({ unit: 'm2', plannedQuantity: 200 });
    expect(readingText(tracked, { percent: 10, quantity: 120 })).toBe('120 m² (60 %)');
    expect(readingText(tracked, { percent: 35 })).toBe('35 %');
    expect(readingText(lot(), { percent: 40, quantity: 12 })).toBe('40 %');
  });

  it('relevés à valider : « à vérifier » d’abord, puis les plus récents', () => {
    const list = pendingReadings(
      [lot(), lot({ id: 'lot-2', name: 'Second œuvre' }), lot({ id: 'gone', deletedAt: 'x' })],
      [
        entry({ id: 'old', date: '2026-12-10' }),
        entry({ id: 'new', date: '2026-12-16', lotId: 'lot-2' }),
        entry({ id: 'review', date: '2026-12-01', needsReview: true }),
        entry({ id: 'done', validatedAt: '2026-12-17T08:00:00.000Z' }),
        entry({ id: 'deleted', deletedAt: '2026-12-17T08:00:00.000Z' }),
        entry({ id: 'orphan', lotId: 'gone' }),
      ],
    );
    expect(list.map((r) => [r.entry.id, r.state])).toEqual([
      ['review', 'review'],
      ['new', 'pending'],
      ['old', 'pending'],
    ]);
  });
});
