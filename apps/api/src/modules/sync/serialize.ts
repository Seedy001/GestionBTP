import { type Role, type SyncEntity, canSeeAmounts, ENTITY_DEFINITIONS } from '@chantier/shared';
import { type DbRow, SERVER_ENTITIES } from './registry';

const META_FIELDS = ['id', 'createdAt', 'updatedAt', 'deletedAt', 'createdBy'] as const;

function toWire(value: unknown, dateOnly: boolean): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value); // montants FCFA : bien en deçà de 2^53
  if (value instanceof Date) {
    return dateOnly ? value.toISOString().slice(0, 10) : value.toISOString();
  }
  // Decimal de Prisma (quantités, pourcentages, heures).
  if (typeof value === 'object' && 'toNumber' in value && typeof value.toNumber === 'function') {
    return (value as { toNumber(): number }).toNumber();
  }
  return value;
}

/**
 * Convertit une ligne de base en objet envoyé au téléphone.
 *
 * Liste BLANCHE de champs : seuls les champs déclarés partent. `company_id` ou tout champ ajouté plus tard au schéma ne fuient jamais par oubli.
 * Les montants sont retirés pour les rôles qui ne doivent pas les voir (chef de chantier).
 */
export function serializeRow(entity: SyncEntity, row: DbRow, role: Role): Record<string, unknown> {
  const definition = ENTITY_DEFINITIONS[entity];
  const config = SERVER_ENTITIES[entity];
  const hideAmounts = !canSeeAmounts(role);

  const out: Record<string, unknown> = {};
  for (const field of META_FIELDS) out[field] = toWire(row[field], false);
  out.serverSeq = Number(row.serverSeq);

  for (const field of [...definition.fields, ...(config.serverFields ?? [])]) {
    if (hideAmounts && definition.amountFields.includes(field)) continue;
    out[field] = toWire(row[field], config.dateOnlyFields.includes(field));
  }
  return out;
}

/** Convertit une charge utile validée en données Prisma (dates seules → Date à minuit UTC, dates et heures → Date). */
export function toDbData(
  entity: SyncEntity,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const { dateOnlyFields, dateTimeFields = [] } = SERVER_ENTITIES[entity];
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;
    if (typeof value === 'string' && dateOnlyFields.includes(key)) {
      data[key] = new Date(`${value}T00:00:00.000Z`);
    } else if (typeof value === 'string' && dateTimeFields.includes(key)) {
      data[key] = new Date(value);
    } else {
      data[key] = value;
    }
  }
  return data;
}
