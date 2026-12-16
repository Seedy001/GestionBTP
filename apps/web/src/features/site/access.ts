import { ENTITY_DEFINITIONS, type SyncEntity } from '@chantier/shared';
import { useSession } from '../../sync/hooks';

/** Le profil connecté peut-il écrire cette entité ? (le comptable consulte seulement). */
export function useCanWrite(entity: SyncEntity): boolean {
  const { user } = useSession();
  return !!user && ENTITY_DEFINITIONS[entity].writeRoles.includes(user.role);
}

/** Jour (heure de Dakar = UTC) d'un horodatage ISO. */
export function dayOf(timestamp: string): string {
  return timestamp.slice(0, 10);
}
