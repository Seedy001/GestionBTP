import {
  type AttendanceStatus,
  type ClientView,
  type LotUnit,
  type PayPeriodDetail,
  type Weather,
  addDaysIso,
  formatDate,
  formatFcfa,
} from '@chantier/shared';
import {
  type Cell,
  type Column,
  type DocumentHeader,
  type TableDocument,
  formatQuantity,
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

// ---------------------------------------------------------------------------------------------
// Journal de chantier (étape 5)
// ---------------------------------------------------------------------------------------------

const WEATHER_LABELS: Record<Weather, string> = {
  ensoleille: 'Ensoleillé',
  nuageux: 'Nuageux',
  pluie: 'Pluie',
};

const PRESENCE_LABELS: Record<AttendanceStatus, string> = {
  present: 'Présent',
  demi_journee: 'Demi-journée',
  retard: 'En retard',
  absent: 'Absent',
};

export interface DailyReportInput {
  header: DocumentHeader;
  projectName: string;
  date: string;
  report: {
    weather: Weather | null;
    headcount: number | null;
    workDone: string | null;
    incidents: string | null;
    observations: string | null;
  } | null;
  /** Pointages du jour, avec le nom de l'ouvrier. */
  attendances: {
    name: string;
    trade: string | null;
    status: AttendanceStatus;
    lateMinutes: number;
  }[];
  /** Réserves ouvertes du chantier. */
  openPunchItems: number;
  photos: { data: Buffer; caption: string }[];
  /** Photos du jour qui n'ont pas pu être mises dans le PDF (fichier pas encore envoyé…). */
  missingPhotos: number;
  generatedAt: Date;
}

/**
 * Journal de chantier d'une journée, à partager (WhatsApp, courriel) : météo, effectif,
 * travaux, incidents, ouvriers pointés et photos du jour. Aucun montant.
 */
export function dailyReportDocument(input: DailyReportInput): TableDocument {
  const { report } = input;
  const present = input.attendances.filter((a) => a.status !== 'absent');
  const headcount = report?.headcount ?? present.length;
  const rows: Cell[][] = [...input.attendances]
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    .map((a) => [
      a.name,
      a.trade ?? '',
      a.status === 'retard' && a.lateMinutes > 0
        ? `${PRESENCE_LABELS.retard} (${a.lateMinutes} min)`
        : PRESENCE_LABELS[a.status],
    ]);
  const notes: string[] = [];
  if (!report) notes.push('Aucun journal saisi pour ce jour : seuls les pointages sont repris.');
  if (input.openPunchItems > 0) {
    notes.push(`Réserves ouvertes sur le chantier : ${input.openPunchItems}.`);
  }
  if (input.missingPhotos > 0) {
    notes.push(
      `${input.missingPhotos} photo(s) du jour pas encore arrivée(s) sur le serveur : non reprise(s) ici.`,
    );
  }
  return {
    header: input.header,
    title: 'Journal de chantier',
    subtitle: [
      `Chantier : ${input.projectName}`,
      `Date : ${formatDate(input.date)}`,
      `Météo : ${report?.weather ? WEATHER_LABELS[report.weather] : 'non renseignée'} · Effectif : ${headcount}`,
    ],
    sections: [
      { title: 'Travaux réalisés', text: report?.workDone ?? '' },
      { title: 'Incidents', text: report?.incidents ?? '' },
      { title: 'Observations', text: report?.observations ?? '' },
    ],
    tableTitle: `Pointage du jour (${present.length} présent(s))`,
    columns: [
      { label: 'Ouvrier', width: 5 },
      { label: 'Métier', width: 3 },
      { label: 'Présence', width: 3 },
    ],
    rows: rows.length > 0 ? rows : [['Aucun pointage ce jour', '', '']],
    notes,
    images: input.photos,
    landscape: false,
    signatures: ['Chef de chantier', 'Conducteur de travaux'],
    fileName: safeFileName(`journal-${input.projectName}-${input.date}`),
    sheetName: 'Journal',
    generatedAt: input.generatedAt,
  };
}

/** Unité d'un lot telle qu'on l'écrit sur un document. */
export const LOT_UNIT_LABELS: Record<LotUnit, string> = {
  m2: 'm²',
  m3: 'm³',
  ml: 'm',
  unite: 'u',
  kg: 'kg',
  tonne: 't',
};

const CLIENT_STATE_LABELS: Record<ClientView['lots'][number]['state'], string> = {
  upcoming: 'À venir',
  in_progress: 'En cours',
  done: 'Terminé',
};

/** « 120 / 450 m² », ou vide pour un lot suivi en %. */
export function quantityText(lot: ClientView['lots'][number]): string {
  if (lot.plannedQuantity === null || lot.doneQuantity === null) return '';
  const unit = lot.unit ? ` ${LOT_UNIT_LABELS[lot.unit]}` : '';
  return `${formatQuantity(lot.doneQuantity)} / ${formatQuantity(lot.plannedQuantity)}${unit}`;
}

export interface ProgressDocumentInput {
  header: DocumentHeader;
  view: ClientView;
  /** Relevés pas encore validés (document du bureau) ; `null` sur le document du client. */
  pendingEntries: number | null;
  photos: { data: Buffer; caption: string }[];
  generatedAt: Date;
}

/**
 * Avancement du chantier par lot, à partager avec le client : relevés validés seulement,
 * quantités faites et prévues, dates prévues, photos choisies par le bureau. Aucun montant.
 */
export function progressDocument(input: ProgressDocumentInput): TableDocument {
  const { view } = input;
  const notes = [
    view.lastValidatedDate
      ? `Avancement d'après les relevés validés par l'entreprise, le dernier le ${formatDate(view.lastValidatedDate)}.`
      : "Aucun relevé d'avancement validé pour l'instant.",
    'Avancement global : moyenne des lots pondérée par leur importance.',
  ];
  if (input.pendingEntries) {
    notes.push(
      `${input.pendingEntries} relevé(s) pas encore validé(s) par le bureau : non repris ici (document interne).`,
    );
  }
  const period =
    view.project.plannedStart && view.project.plannedEnd
      ? `Prévu du ${formatDate(view.project.plannedStart)} au ${formatDate(view.project.plannedEnd)}`
      : null;
  return {
    header: input.header,
    title: 'Avancement du chantier',
    subtitle: [
      `Chantier : ${view.project.name}`,
      ...(view.project.clientName ? [`Maître d'ouvrage : ${view.project.clientName}`] : []),
      ...(period ? [period] : []),
      `Avancement global : ${formatQuantity(view.percent)} %`,
    ],
    columns: [
      { label: 'Lot', width: 5 },
      { label: 'Fait / prévu', width: 3 },
      { label: 'Avancement', width: 2 },
      { label: 'État', width: 2 },
      { label: 'Début prévu', width: 2 },
      { label: 'Fin prévue', width: 2 },
    ],
    rows:
      view.lots.length > 0
        ? view.lots.map((lot) => [
            lot.name,
            quantityText(lot),
            `${formatQuantity(lot.percent)} %`,
            CLIENT_STATE_LABELS[lot.state],
            lot.plannedStart ? formatDate(lot.plannedStart) : '',
            lot.plannedEnd ? formatDate(lot.plannedEnd) : '',
          ])
        : [['Aucun lot', '', '', '', '', '']],
    notes,
    images: input.photos,
    landscape: false,
    fileName: safeFileName(`avancement-${view.project.name}-${view.generatedAt.slice(0, 10)}`),
    sheetName: 'Avancement',
    generatedAt: input.generatedAt,
  };
}
