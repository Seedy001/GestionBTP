import { execSync } from 'node:child_process';

/** Recharge les données de démonstration : chaque exécution part du même état. */
export default function globalSetup(): void {
  execSync('pnpm --filter @chantier/api db:seed -- --reset', {
    stdio: 'inherit',
    cwd: new URL('../../..', import.meta.url).pathname,
  });
}
