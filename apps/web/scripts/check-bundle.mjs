/**
 * Vérifie le budget de performance : JavaScript INITIAL < 300 Ko gzip.
 * « Initial » = les scripts référencés par index.html (les pages chargées à la demande
 * ne comptent pas). Usage : pnpm --filter @chantier/web build && pnpm --filter @chantier/web bundle:check
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = 300;
const dist = new URL('../dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'index.html'), 'utf8');

const initial = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (initial.length === 0) {
  console.error('Aucun script trouvé dans dist/index.html : lancer « pnpm build » d’abord.');
  process.exit(1);
}

let total = 0;
for (const file of new Set(initial)) {
  const size = gzipSync(readFileSync(join(dist, file))).length;
  total += size;
  console.log(`${(size / 1024).toFixed(1).padStart(8)} Ko gzip  ${file}`);
}
const totalKb = total / 1024;
console.log(`${totalKb.toFixed(1).padStart(8)} Ko gzip  TOTAL initial (budget : ${BUDGET_KB} Ko)`);

if (totalKb > BUDGET_KB) {
  console.error(`Budget dépassé de ${(totalKb - BUDGET_KB).toFixed(1)} Ko.`);
  process.exit(1);
}
