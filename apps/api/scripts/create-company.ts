/**
 * Crée une entreprise et son compte patron, quand l'inscription publique est fermée
 * (ALLOW_REGISTRATION=false en production). Voir docs/EXPLOITATION.md.
 *
 * Usage (développement) :
 *   pnpm --filter @chantier/api company:create -- --entreprise "BTP Thiès" --patron "Awa Diop" --utilisateur awa.diop --telephone 771234567
 * Usage (serveur, image de production) :
 *   docker compose run --rm api node dist/scripts/create-company.js --entreprise … --patron … --utilisateur … --telephone …
 *
 * Le mot de passe du patron est demandé au clavier (jamais en argument : il resterait dans
 * l'historique du terminal). Il peut aussi arriver sur l'entrée standard, une seule ligne.
 */
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { createPrisma } from '../src/db';
import { loadEnv } from '../src/env';
import { CompanyCreationError, createCompanyAsOperator } from '../src/modules/company/create';

async function readPassword(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  if (process.stdin.isTTY) {
    process.stdout.write(
      'Mot de passe du patron (10 caractères minimum, lettres, chiffres et une majuscule, non affiché) : ',
    );
    process.stdin.setRawMode(true);
    return new Promise((resolve) => {
      let value = '';
      const onData = (chunk: Buffer) => {
        for (const char of chunk.toString('utf8')) {
          if (char === '\r' || char === '\n') {
            process.stdin.setRawMode(false);
            process.stdin.off('data', onData);
            process.stdout.write('\n');
            rl.close();
            resolve(value);
            return;
          }
          if (char === '\u0003') process.exit(130);
          value = char === '\u007f' ? value.slice(0, -1) : value + char;
        }
      };
      process.stdin.on('data', onData);
    });
  }
  for await (const line of rl) return line.trim();
  return '';
}

// « pnpm … company:create -- --entreprise … » transmet aussi le « -- » : on l'ignore.
const argv = process.argv.slice(2);
if (argv[0] === '--') argv.shift();
const { values } = parseArgs({
  args: argv,
  options: {
    entreprise: { type: 'string' },
    patron: { type: 'string' },
    utilisateur: { type: 'string' },
    telephone: { type: 'string' },
  },
});

if (!values.entreprise || !values.patron || !values.utilisateur || !values.telephone) {
  console.error(
    'Usage : create-company --entreprise "Nom" --patron "Prénom Nom" --utilisateur prenom.nom --telephone 77XXXXXXX',
  );
  process.exit(2);
}

const env = loadEnv();
const prisma = createPrisma(env.DATABASE_URL);
try {
  const password = await readPassword();
  const { company, user } = await createCompanyAsOperator(prisma, {
    companyName: values.entreprise,
    ownerName: values.patron,
    username: values.utilisateur,
    phone: values.telephone,
    password,
  });
  console.log(
    `Entreprise « ${company.name} » créée. Le patron se connecte avec le nom d’utilisateur « ${user.username} ».`,
  );
} catch (error) {
  if (error instanceof CompanyCreationError) console.error(error.message);
  else if (error instanceof ZodError)
    console.error(
      `Données refusées : ${error.issues.map((i) => `${i.path.join('.')} (${i.message})`).join(', ')}`,
    );
  else throw error;
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
