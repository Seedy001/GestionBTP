import {
  type AttendanceStatus,
  type PayPeriodDetail,
  addDaysIso,
  formatDate,
  formatFcfa,
} from '@chantier/shared';
import {
  type Cell,
  type Column,
  type DocumentHeader,
  type TableDocument,
  safeFileName,
} from './table';

/** Lettre d'un statut dans la fiche de pointage. */
export const STATUS_CODES: Record<AttendanceStatus, string> = {
  present: 'P',
  absent: 'A',
  demi_journee: '½',
  retard: 'R',
};

const DAYS_WORKED: Record<AttendanceStatus, number> = {
  present: 1,
  retard: 1,
  demi_journee: 0.5,
  absent: 0,
};

const WEEKDAYS = ['di', 'lu', 'ma', 'me', 'je', 've', 'sa'];

/** Retards d'un ouvrier sur la période : « 2 (35 min) », « 1 » si la durée n'est pas notée. */
export function lateText(days: number, minutes: number): string {
  if (days === 0) return '';
  return minutes > 0 ? `${days} (${minutes} min)` : String(days);
}

export interface SheetAttendance {
  workerId: string;
  date: string;
  status: AttendanceStatus;
  overtimeHours: number;
  nightHours: number;
  /** Minutes de retard notées (statut « retard »), sans effet sur la paie. */
  lateMinutes: number | null;
  validated: boolean;
  needsReview: boolean;
}

export interface SheetWorker {
  id: string;
  name: string;
  trade: string | null;
}

export interface AttendanceSheetInput {
  header: DocumentHeader;
  projectName: string;
  from: string;
  to: string;
  workers: SheetWorker[];
  attendances: SheetAttendance[];
  generatedAt: Date;
}

/** Jours de la période, du premier au dernier inclus. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDaysIso(day, 1)) days.push(day);
  return days;
}

/**
 * Fiche de pointage : une ligne par ouvrier, une colonne par jour (P, A, ½, R, heures sup),
 * puis les totaux. Aucun montant : le chef de chantier peut l'éditer pour ses chantiers.
 */
export function attendanceSheet(input: AttendanceSheetInput): TableDocument {
  const days = daysBetween(input.from, input.to);
  const byKey = new Map(input.attendances.map((a) => [`${a.workerId}|${a.date}`, a]));
  let unvalidated = 0;
  let toReview = 0;

  const rows: Cell[][] = input.workers.map((worker) => {
    let worked = 0;
    let overtime = 0;
    let night = 0;
    let lateDays = 0;
    let lateMinutes = 0;
    const cells = days.map((day): Cell => {
      const entry = byKey.get(`${worker.id}|${day}`);
      if (!entry) return '';
      worked += DAYS_WORKED[entry.status];
      overtime += entry.overtimeHours;
      night += entry.nightHours;
      if (!entry.validated) unvalidated += 1;
      if (entry.needsReview) toReview += 1;
      let code = STATUS_CODES[entry.status];
      if (entry.status === 'retard') {
        lateDays += 1;
        if (entry.lateMinutes) {
          lateMinutes += entry.lateMinutes;
          code += `${entry.lateMinutes}'`;
        }
      }
      if (entry.overtimeHours > 0) code += `+${String(entry.overtimeHours).replace('.', ',')}`;
      if (entry.needsReview) code += '!';
      else if (!entry.validated) code += '*';
      return code;
    });
    return [
      worker.name,
      worker.trade ?? '',
      ...cells,
      worked,
      overtime,
      night,
      lateText(lateDays, lateMinutes),
    ];
  });

  const columns: Column[] = [
    { label: 'Ouvrier', width: 9 },
    { label: 'Métier', width: 5.4 },
    ...days.map((day) => {
      const date = new Date(`${day}T12:00:00Z`);
      return { label: `${WEEKDAYS[date.getUTCDay()]} ${day.slice(8)}`, width: 2.6 };
    }),
    { label: 'Jours', width: 3, kind: 'number' },
    { label: 'H sup', width: 3, kind: 'number' },
    { label: 'Dont nuit', width: 4, kind: 'number' },
    { label: 'Retards', width: 4 },
  ];

  const notes = [
    "Légende : P présent, A absent, ½ demi-journée, R retard (R15' = 15 minutes de retard) ; +2 = 2 heures supplémentaires.",
  ];
  if (unvalidated > 0) notes.push(`* ${unvalidated} pointage(s) pas encore validé(s).`);
  if (toReview > 0) notes.push(`! ${toReview} pointage(s) à vérifier (deux saisies différentes).`);

  return {
    header: input.header,
    title: 'Fiche de pointage',
    subtitle: [
      `Chantier : ${input.projectName}`,
      `Période : du ${formatDate(input.from)} au ${formatDate(input.to)}`,
    ],
    columns,
    rows,
    notes,
    landscape: days.length > 7,
    signatures: ['Le chef de chantier', 'Le conducteur de travaux'],
    fileName: safeFileName(`pointage-${input.projectName}-${input.from}-${input.to}`),
    sheetName: 'Pointage',
    generatedAt: input.generatedAt,
  };
}

const STATUS_LABELS: Record<PayPeriodDetail['status'], string> = {
  ouverte: 'ouverte',
  cloturee: 'clôturée',
  payee: 'payée',
};

/** Résumé lisible de la grille appliquée à une paie (en bas de l'état). */
export function rulesNote(period: PayPeriodDetail): string {
  const { rules } = period;
  let previous = rules.weeklyThresholdHours;
  const bands = rules.bands.map((band) => {
    const label =
      band.upToHour === null
        ? `au-delà de ${previous} h : +${band.rate} %`
        : `de ${previous + 1} à ${band.upToHour} h : +${band.rate} %`;
    if (band.upToHour !== null) previous = band.upToHour;
    return label;
  });
  return (
    `Taux appliqués : semaine de ${rules.weeklyThresholdHours} h, journée de ${period.hoursPerDay} h ; ` +
    `heures sup de jour ${bands.join(', ')} ; nuit +${rules.nightRate} % ; ` +
    `dimanche +${rules.sundayRate} % (nuit +${rules.sundayNightRate} %) ; ` +
    `jour férié +${rules.holidayRate} % (nuit +${rules.holidayNightRate} %) ; ` +
    `SMIG horaire ${formatFcfa(rules.smigHourly)}.`
  );
}

/**
 * État de paie d'une période clôturée, avec une colonne d'émargement : il sert de feuille
 * de paiement signée par chaque ouvrier.
 */
export function payrollStatement(input: {
  header: DocumentHeader;
  projectName: string;
  period: PayPeriodDetail;
  generatedAt: Date;
}): TableDocument {
  const { period } = input;
  const rows: Cell[][] = period.lines.map((line) => [
    line.belowSmig ? `${line.name} *` : line.name,
    line.trade ?? '',
    line.excluded ? null : line.daysWorked,
    line.excluded ? null : line.overtimeHours,
    line.excluded ? null : line.nightHours,
    lateText(line.lateDays, line.lateMinutes),
    line.excluded ? 'à la tâche' : line.dailyRate,
    line.excluded ? null : line.premiums,
    line.excluded ? null : line.gross,
    '',
  ]);
  const columns: Column[] = [
    { label: 'Ouvrier', width: 10 },
    { label: 'Métier', width: 6 },
    { label: 'Jours', width: 3.2, kind: 'number' },
    { label: 'H sup', width: 3.2, kind: 'number' },
    { label: 'Dont nuit', width: 3.6, kind: 'number' },
    { label: 'Retards', width: 4 },
    { label: 'Taux jour', width: 5.4, kind: 'fcfa' },
    { label: 'Majorations', width: 5.6, kind: 'fcfa' },
    { label: 'Montant brut', width: 6.2, kind: 'fcfa' },
    { label: 'Émargement', width: 7 },
  ];
  const notes = [rulesNote(period)];
  if (period.holidays.length > 0) {
    notes.push(
      `Jours fériés de la période : ${period.holidays
        .map((h) => `${formatDate(h.date)} (${h.name})`)
        .join(', ')}.`,
    );
  }
  if (period.lines.some((l) => l.belowSmig)) {
    notes.push('* Taux horaire inférieur au SMIG : à corriger avant paiement.');
  }
  if (period.lines.some((l) => l.lateDays > 0)) {
    notes.push(
      'Retards : journées payées en entier. La durée est notée pour information ; une retenue éventuelle est à décider par le comptable ou les RH.',
    );
  }
  notes.push('Montants bruts, sans retenue ni avance déduite.');

  return {
    header: input.header,
    title: 'État de paie des ouvriers',
    subtitle: [
      `Chantier : ${input.projectName}`,
      `Période : du ${formatDate(period.from)} au ${formatDate(period.to)}`,
      `Paie ${STATUS_LABELS[period.status]}${
        period.closedAt ? ` le ${formatDate(period.closedAt)}` : ''
      }`,
    ],
    columns,
    rows,
    total: ['Total', '', null, null, null, '', null, null, period.total, ''],
    notes,
    landscape: true,
    signatures: ['Établi par', 'Visa du patron'],
    fileName: safeFileName(`paie-${input.projectName}-${period.from}-${period.to}`),
    sheetName: 'Paie',
    generatedAt: input.generatedAt,
  };
}
