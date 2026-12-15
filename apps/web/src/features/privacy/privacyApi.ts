import { type PrivacyAcceptResponse, type SessionUser } from '@chantier/shared';
import { shareOrDownload } from '../../components/ExportButtons';
import { apiFile, apiSend } from '../../lib/api';
import { session } from '../../sync/runtime';

/** Enregistre la lecture de la note et met à jour la session locale. */
export async function acceptPrivacyNotice(user: SessionUser): Promise<void> {
  const result = await apiSend<PrivacyAcceptResponse>('POST', '/privacy/accept');
  session.updateUser({ ...user, privacyNoticeVersion: result.privacyNoticeVersion });
}

/** Télécharge (ou partage) un export de données au format JSON. Renvoie le nom du fichier. */
export async function downloadPersonalData(path: string, fallbackName: string): Promise<string> {
  const file = await apiFile(path, fallbackName);
  await shareOrDownload(file, file.name);
  return file.name;
}
