import type { ProjectRow } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db } from '../sync/runtime';

/**
 * Chantier actif : celui sur lequel portent les actions de l'écran « Aujourd'hui ».
 * Mémorisé sur le téléphone (un chef de chantier travaille le plus souvent sur le même).
 */
const STORAGE_KEY = 'cf.activeProject';
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Stockage indisponible : le choix vaut pour cette session d'écran seulement.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface ActiveProject {
  /** `undefined` pendant la lecture de la base locale. */
  projects: ProjectRow[] | undefined;
  active: ProjectRow | null;
}

export function useActiveProject(): ActiveProject {
  const storedId = useSyncExternalStore(subscribe, read);
  const projects = useLiveQuery(async () => {
    const rows = await db.project.toArray();
    return rows
      .filter((p) => !p.deletedAt && p.status !== 'termine')
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  });
  // À défaut de choix mémorisé (ou si le chantier a disparu) : le premier par ordre alphabétique.
  const active = projects?.find((p) => p.id === storedId) ?? projects?.[0] ?? null;
  return { projects, active };
}
