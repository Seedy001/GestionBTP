import {
  type ClientView,
  type LotUnit,
  CLIENT_VIEW_MAX_PHOTOS,
  clientLotState,
  lastQuantity,
  lotProgress,
  progressPoints,
  projectPercent,
  todayInDakar,
} from '@chantier/shared';
import type { Db } from '../../db';
import { notFound } from '../../lib/errors';
import { isoDay } from '../payroll/service';

const toNumber = (value: { toNumber(): number } | null): number | null =>
  value === null ? null : value.toNumber();

/** Ce que la page du client (et le PDF d'avancement) montre, avec ce qui reste au bureau. */
export interface ProgressReport {
  view: ClientView;
  /** Relevés pas encore validés : comptés pour le bureau, jamais montrés au client. */
  pendingEntries: number;
}

/**
 * Avancement d'un chantier tel que le client le voit : relevés VALIDÉS seulement, par lot, et
 * photos choisies par le bureau. Aucun montant, aucun nom d'ouvrier.
 */
export async function buildProgressReport(
  db: Db,
  companyId: string,
  projectId: string,
  today = todayInDakar(),
): Promise<ProgressReport> {
  const project = await db.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null },
    select: {
      name: true,
      clientName: true,
      address: true,
      plannedStart: true,
      plannedEnd: true,
      company: { select: { name: true, phone: true } },
    },
  });
  if (!project) throw notFound();

  const base = { companyId, projectId, deletedAt: null };
  const [lots, entries, photos] = await Promise.all([
    db.lot.findMany({ where: base, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
    db.progressEntry.findMany({ where: base }),
    db.photo.findMany({
      where: { ...base, clientVisible: true, uploadStatus: 'envoyee' },
      orderBy: { takenAt: 'desc' },
      take: CLIENT_VIEW_MAX_PHOTOS,
      select: { id: true, caption: true, takenAt: true, lotId: true },
    }),
  ]);

  const lotNames = new Map(lots.map((lot) => [lot.id, lot.name]));
  let lastValidatedDate: string | null = null;
  const viewLots = lots.map((lot) => {
    const plannedQuantity = toNumber(lot.plannedQuantity);
    const quantityLot = { plannedQuantity };
    const validated = entries
      .filter((e) => e.lotId === lot.id && e.validatedAt !== null)
      .map((e) => ({
        date: isoDay(e.date),
        percent: e.percent.toNumber(),
        quantity: toNumber(e.quantity),
      }));
    const progress = lotProgress(progressPoints(quantityLot, validated), today);
    if (progress.lastDate && (!lastValidatedDate || progress.lastDate > lastValidatedDate)) {
      lastValidatedDate = progress.lastDate;
    }
    return {
      weight: lot.weight.toNumber(),
      name: lot.name,
      unit: (lot.unit as LotUnit | null) ?? null,
      plannedQuantity,
      doneQuantity: lastQuantity(quantityLot, validated, today),
      percent: progress.percent,
      plannedStart: lot.plannedStart ? isoDay(lot.plannedStart) : null,
      plannedEnd: lot.plannedEnd ? isoDay(lot.plannedEnd) : null,
      state: clientLotState(progress.percent),
      lastDate: progress.lastDate,
    };
  });

  const view: ClientView = {
    company: { name: project.company.name, phone: project.company.phone },
    project: {
      name: project.name,
      clientName: project.clientName,
      address: project.address,
      plannedStart: project.plannedStart ? isoDay(project.plannedStart) : null,
      plannedEnd: project.plannedEnd ? isoDay(project.plannedEnd) : null,
    },
    percent: projectPercent(viewLots),
    lastValidatedDate,
    lots: viewLots.map(({ weight: _weight, ...lot }) => lot),
    photos: photos.map((photo) => ({
      id: photo.id,
      caption: photo.caption,
      takenAt: photo.takenAt.toISOString(),
      lotName: photo.lotId ? (lotNames.get(photo.lotId) ?? null) : null,
    })),
    generatedAt: new Date().toISOString(),
  };
  return { view, pendingEntries: entries.filter((e) => e.validatedAt === null).length };
}
