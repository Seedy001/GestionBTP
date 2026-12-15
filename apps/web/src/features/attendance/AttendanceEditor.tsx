import {
  ATTENDANCE_STATUSES,
  type AttendanceRow,
  type AttendanceStatus,
  type WorkerRow,
  formatDate,
} from '@chantier/shared';
import { Check } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, TextField } from '../../components/form';
import { Button } from '../../components/ui';
import { db, syncClient } from '../../sync/runtime';

const hours = (value: string) => Number(value.trim().replace(',', '.') || '0');

/** Vérifie les heures saisies ; renvoie la clé d'erreur à afficher, ou `null`. */
export function checkHours(overtime: number, night: number): string | null {
  if (!Number.isFinite(overtime) || overtime < 0 || overtime > 24) return 'overtime_invalid';
  if (!Number.isFinite(night) || night < 0 || night > 24) return 'night_invalid';
  if (night > overtime) return 'night_over_overtime';
  return null;
}

/**
 * Minutes de retard saisies : vide ou 0 = durée pas notée (`null`), sinon un nombre entier
 * de minutes entre 1 et 720. Renvoie `'invalid'` si la saisie n'est pas lisible.
 */
export function parseLateMinutes(value: string): number | null | 'invalid' {
  const text = value.trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return 'invalid';
  const minutes = Number(text);
  if (minutes === 0) return null;
  return minutes > 720 ? 'invalid' : minutes;
}

interface Props {
  worker: WorkerRow;
  attendance: AttendanceRow | undefined;
  projectId: string;
  date: string;
  enqueue: (task: () => Promise<void>) => void;
  onClose: () => void;
}

/**
 * Détail du pointage d'un ouvrier : statut, minutes de retard, heures supplémentaires et part
 * faite de nuit. Le retard est seulement noté : la paie n'en retire rien.
 */
export function AttendanceEditor({ worker, attendance, projectId, date, enqueue, onClose }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AttendanceStatus>(attendance?.status ?? 'present');
  const [overtime, setOvertime] = useState(String(attendance?.overtimeHours ?? 0));
  const [night, setNight] = useState(String(attendance?.nightHours ?? 0));
  const [late, setLate] = useState(attendance?.lateMinutes ? String(attendance.lateMinutes) : '');
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const overtimeHours = status === 'absent' ? 0 : hours(overtime);
    const nightHours = status === 'absent' ? 0 : hours(night);
    const problem = checkHours(overtimeHours, nightHours);
    if (problem) {
      setError(t(`attendance.errors.${problem}`));
      return;
    }
    const parsedLate = status === 'retard' ? parseLateMinutes(late) : null;
    if (parsedLate === 'invalid') {
      setError(t('attendance.errors.late_invalid'));
      return;
    }
    const lateMinutes = parsedLate;
    enqueue(async () => {
      // Relu au moment d'écrire : un autre appui a pu créer le pointage entre-temps.
      const existing = await db.attendance
        .where('[workerId+projectId+date]')
        .equals([worker.id, projectId, date])
        .filter((a) => !a.deletedAt)
        .first();
      if (!existing) {
        await syncClient.create('attendance', {
          projectId,
          workerId: worker.id,
          date,
          status,
          overtimeHours,
          nightHours,
          lateMinutes,
        });
      } else if (!existing.validatedAt) {
        await syncClient.update('attendance', existing.id, {
          status,
          overtimeHours,
          nightHours,
          lateMinutes,
        });
      }
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-ink/60 p-4 sm:items-center">
      <form
        onSubmit={submit}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendance-editor-title"
        className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-paper p-5"
      >
        <div>
          <h2 id="attendance-editor-title" className="text-xl font-bold">
            {worker.name}
          </h2>
          <p className="text-base text-ink-soft">{formatDate(date)}</p>
        </div>

        <fieldset>
          <legend className="text-base font-bold">{t('attendance.statusLabel')}</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {ATTENDANCE_STATUSES.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
                className={`flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 px-3 text-base font-bold ${
                  status === value ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
                }`}
              >
                {status === value && <Check aria-hidden="true" className="size-5" />}
                {t(`attendance.status.${value}`)}
              </button>
            ))}
          </div>
        </fieldset>

        {status === 'retard' && (
          <TextField
            label={t('attendance.lateMinutes')}
            inputMode="numeric"
            value={late}
            onChange={(e) => setLate(e.target.value)}
            hint={t('attendance.lateHint')}
          />
        )}

        {status !== 'absent' && (
          <>
            <TextField
              label={t('attendance.overtimeHours')}
              inputMode="decimal"
              value={overtime}
              onChange={(e) => setOvertime(e.target.value)}
              hint={t('attendance.overtimeHint')}
            />
            <TextField
              label={t('attendance.nightHours')}
              inputMode="decimal"
              value={night}
              onChange={(e) => setNight(e.target.value)}
              hint={t('attendance.nightHint')}
            />
          </>
        )}

        {error && <Alert>{error}</Alert>}

        <div className="grid gap-3">
          <Button type="submit">{t('common.save')}</Button>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </div>
  );
}
