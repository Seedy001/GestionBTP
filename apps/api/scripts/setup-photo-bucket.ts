/**
 * Prépare le stockage des photos : crée le compartiment s'il n'existe pas et active le
 * versionnage (une photo écrasée ou supprimée par erreur reste récupérable).
 *
 * Usage : pnpm --filter @chantier/api photos:setup
 * En production, lancé à chaque déploiement par le service « photos-init » (deploy/compose.yml) :
 * si le stockage n'est pas prêt, l'API ne démarre pas et deploy.sh revient en arrière.
 */
import { loadEnv } from '../src/env';
import { S3PhotoStorage, s3SettingsFromEnv } from '../src/lib/photo-storage';

const env = loadEnv();
const settings = s3SettingsFromEnv(env);
if (!settings) {
  console.error('Stockage des photos non configuré : S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY.');
  process.exit(1);
}
try {
  const result = await new S3PhotoStorage(settings).ensureBucket();
  console.log(
    `Stockage des photos prêt : compartiment « ${settings.bucket} » ${
      result === 'created' ? 'créé' : 'déjà présent'
    }, versionnage actif.`,
  );
} catch (error) {
  console.error(
    `Stockage des photos injoignable ou refusé (${settings.endpoint ?? 'S3'}, « ${settings.bucket} ») :`,
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
}
