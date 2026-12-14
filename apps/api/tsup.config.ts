import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: true,
  // Les paquets du monorepo sont en TypeScript source : on les embarque dans le bundle.
  noExternal: [/^@chantier\//],
});
