import { defineConfig } from 'tsup';

export default defineConfig({
  // Le serveur et les commandes d'exploitation lancées dans le conteneur de production.
  entry: {
    server: 'src/server.ts',
    'scripts/purge-expired': 'scripts/purge-expired.ts',
    'scripts/create-company': 'scripts/create-company.ts',
    'scripts/setup-photo-bucket': 'scripts/setup-photo-bucket.ts',
  },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: true,
  // Les paquets du monorepo sont en TypeScript source : on les embarque dans le bundle.
  noExternal: [/^@chantier\//],
});
