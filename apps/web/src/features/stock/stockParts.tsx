import {
  MATERIAL_UNITS,
  type MaterialRow,
  type MaterialUnit,
  canDecideMaterialRequest,
  formatQuantity,
} from '@chantier/shared';
import { useTranslation } from 'react-i18next';
import { SelectField, TextField } from '../../components/form';
import { useSession } from '../../sync/hooks';
import { syncClient } from '../../sync/runtime';

/** Valeur spéciale du menu des matériaux : « ajouter un matériau ». */
export const NEW_MATERIAL = '__new';

/** « 12 sacs », « 2,5 tonnes » (unité au pluriel selon la quantité). */
export function useQuantityLabel() {
  const { t } = useTranslation();
  return (quantity: number, unit: MaterialUnit | undefined) =>
    `${formatQuantity(quantity)} ${t(`stock.units.${unit ?? 'unite'}`, { count: Math.abs(quantity) })}`;
}

/** Bureau (patron, conducteur de travaux) : décide des demandes et gère tout le catalogue. */
export function useIsOffice(): boolean {
  const { user } = useSession();
  return !!user && canDecideMaterialRequest(user.role);
}

/** Le profil connecté peut-il modifier cette fiche du catalogue ? (bureau, ou celui qui l'a créée) */
export function useCanEditCatalogEntry(): (row: { createdBy?: string | null }) => boolean {
  const { user } = useSession();
  const office = useIsOffice();
  return (row) => office || (!!user && row.createdBy === user.id);
}

export interface MaterialChoice {
  materialId: string;
  newName: string;
  newUnit: MaterialUnit;
}

export const EMPTY_MATERIAL_CHOICE: MaterialChoice = {
  materialId: '',
  newName: '',
  newUnit: 'sac',
};

/**
 * Choix d'un matériau du catalogue, avec la possibilité d'en ajouter un sur place
 * (le chef de chantier ne doit pas être bloqué par un catalogue incomplet).
 */
export function MaterialPicker({
  label,
  materials,
  value,
  onChange,
  error,
  allowNew = true,
}: {
  label: string;
  materials: readonly MaterialRow[];
  value: MaterialChoice;
  onChange: (value: MaterialChoice) => void;
  error?: string | null;
  allowNew?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <SelectField
        label={label}
        value={value.materialId}
        error={value.materialId === NEW_MATERIAL ? null : error}
        onChange={(event) => onChange({ ...value, materialId: event.target.value })}
      >
        <option value="">{t('stock.chooseMaterial')}</option>
        {materials.map((material) => (
          <option key={material.id} value={material.id}>
            {material.name} ({t(`stock.units.${material.unit}`, { count: 2 })})
          </option>
        ))}
        {allowNew && <option value={NEW_MATERIAL}>{t('stock.newMaterialOption')}</option>}
      </SelectField>
      {value.materialId === NEW_MATERIAL && (
        <div className="space-y-3 rounded-xl bg-surface p-3">
          <TextField
            label={t('stock.materialName')}
            value={value.newName}
            maxLength={120}
            placeholder={t('stock.materialNamePlaceholder')}
            error={error}
            onChange={(event) => onChange({ ...value, newName: event.target.value })}
          />
          <UnitSelect
            value={value.newUnit}
            onChange={(newUnit) => onChange({ ...value, newUnit })}
          />
        </div>
      )}
    </div>
  );
}

export function UnitSelect({
  value,
  onChange,
}: {
  value: MaterialUnit;
  onChange: (unit: MaterialUnit) => void;
}) {
  const { t } = useTranslation();
  return (
    <SelectField
      label={t('stock.unit')}
      value={value}
      onChange={(event) => onChange(event.target.value as MaterialUnit)}
    >
      {MATERIAL_UNITS.map((unit) => (
        <option key={unit} value={unit}>
          {t(`stock.unitNames.${unit}`)}
        </option>
      ))}
    </SelectField>
  );
}

/** Le choix est-il complet ? */
export function isMaterialChoiceValid(choice: MaterialChoice): boolean {
  return choice.materialId === NEW_MATERIAL ? choice.newName.trim() !== '' : !!choice.materialId;
}

/**
 * Identifiant du matériau choisi : crée la fiche du catalogue si c'est un nouveau matériau
 * (sauf si un matériau du même nom existe déjà : on le reprend).
 */
export async function resolveMaterial(
  choice: MaterialChoice,
  materials: readonly MaterialRow[],
): Promise<string> {
  if (choice.materialId !== NEW_MATERIAL) return choice.materialId;
  const name = choice.newName.trim();
  const same = materials.find(
    (m) =>
      m.name.localeCompare(name, 'fr', { sensitivity: 'base' }) === 0 && m.unit === choice.newUnit,
  );
  if (same) return same.id;
  return syncClient.create('material', { name, unit: choice.newUnit });
}
