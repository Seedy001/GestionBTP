# ChantierFacile

Gestion de chantier pour les PME du BTP au Sénégal. L'application fonctionne sans connexion et
se synchronise au retour du réseau. Elle gère le chantier (pointage, avancement, photos,
matériaux) ; la paie déclarable, la comptabilité et les paiements restent au comptable ou aux
RH, qui reçoivent les heures validées et l'état de paie brut.

**État : étape 7.** Authentification, rôles, synchronisation hors ligne, PWA installable,
pointage complet (demi-journée, retard, heures sup et de nuit, rattrapage), validation, écrans
des chantiers, ouvriers et comptes, état de paie brut, mot de passe oublié, fiche de pointage
et état de paie en PDF et Excel, données personnelles, mise en service (déploiement,
sauvegardes, supervision), journal du chantier en PDF, photos, réserves, planning par lot, stock des matériaux,
livraisons et demandes de matériaux (quantités seulement), avancement par lot en quantités,
validé par le bureau, et page de lecture pour le client (lien sans compte, sans montant). Voir
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) et [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md)
(les taux de paie y sont **à valider**).

**Suite :** l'ordre des étapes de travail et leurs tickets sont dans
[docs/ROADMAP.md](docs/ROADMAP.md). Étape 9 (#10) : connexion par nom d'utilisateur,
règle du mot de passe et blocage d'un compte après 5 mots de passe faux.

## Démarrer en moins de 10 minutes

Prérequis : Node 22 ou plus, pnpm 10 (`corepack enable`), Docker.

```bash
cp .env.example .env                    # 1. configuration locale
docker compose up -d postgres s3        # 2. base de données et stockage des photos
pnpm install                            # 3. dépendances
pnpm db:migrate                         # 4. création des tables
pnpm db:seed                            # 5. données de démonstration
pnpm dev                                # 6. API (port 3000) + application (port 5173)
```

Ouvrir <http://localhost:5173> et se connecter avec un compte de démonstration, par son nom
d'utilisateur (mot de passe : `Chantier2026`, avec un C majuscule). Une base remplie avant
la règle de la majuscule demande un nouveau mot de passe à la connexion : relancez `pnpm db:seed -- --reset`
pour repartir des comptes de démonstration.

| Rôle                  | Nom d'utilisateur | Ce qu'il voit                            |
| --------------------- | ----------------- | ---------------------------------------- |
| Patron                | `awa.diagne`      | Tout, montants compris                   |
| Conducteur de travaux | `babacar.gueye`   | Tout, montants compris                   |
| Chef de chantier      | `amadou.sy`       | Chantiers et pointage, **aucun montant** |
| Comptable             | `fatou.mbaye`     | Tout, montants compris                   |

### Essayer le mode hors ligne

Le service worker n'est actif que sur la version construite :

```bash
pnpm --filter @chantier/api dev                                   # terminal 1
pnpm --filter @chantier/web build && pnpm --filter @chantier/web preview   # terminal 2
```

1. Ouvrir <http://localhost:4173>, se connecter en chef de chantier, attendre
   « Tout est synchronisé ».
2. Outils de développement → Réseau → **Hors ligne**.
3. Aujourd'hui → **Pointer** → « Tous présents », puis corriger un ouvrier.
   Le bandeau affiche « Hors ligne · 8 éléments en attente ».
4. Recharger la page : l'application s'ouvre et les saisies sont toujours là.
5. Repasser en ligne : le bandeau revient à « Tout est synchronisé ».

### Essayer le mot de passe oublié

En développement (`OTP_PROVIDER=console`), aucun SMS ni message WhatsApp ne part : le code à
6 chiffres est écrit dans le terminal de l'API (ligne « OTP de développement »). Écran de
connexion → « Mot de passe oublié ? ».

## Commandes

| Commande                                                                                | Effet                                                                 |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev`                                                                              | API et application en mode développement                              |
| `pnpm lint`                                                                             | ESLint et vérification des types                                      |
| `pnpm db:test:prepare`                                                                  | Crée et migre la base de test (une fois, puis après chaque migration) |
| `pnpm test`                                                                             | Tests unitaires, API et synchronisation (PostgreSQL requis)           |
| `pnpm e2e`                                                                              | Scénarios Playwright hors ligne                                       |
| `pnpm build`                                                                            | Build de production                                                   |
| `pnpm db:seed -- --reset`                                                               | Recharge les données de démonstration                                 |
| `pnpm --filter @chantier/api company:create -- --entreprise … --patron … --telephone …` | Crée une entreprise et son patron (inscription fermée en production)  |

Pour Playwright, la première fois : `pnpm --filter @chantier/web exec playwright install chromium`
(ou `PW_CHANNEL=chrome pnpm e2e` pour utiliser le Chrome déjà installé).

## Production

Tout ce qu'il faut pour mettre en service, sauvegarder et surveiller est dans
[docs/EXPLOITATION.md](docs/EXPLOITATION.md) et le dossier [deploy/](deploy/).

## Variables d'environnement

Toutes sont décrites dans [.env.example](.env.example). En production, définir au minimum
`DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS`, `NODE_ENV=production`,
`ALLOW_REGISTRATION=false` et `OTP_PROVIDER=disabled` (tant qu'aucun fournisseur SMS ou
WhatsApp n'est branché). L'API refuse de démarrer en production avec les secrets d'exemple ou
avec `OTP_PROVIDER=console` ou `ALLOW_REGISTRATION=true`. Facultatif : `SENTRY_DSN` pour le
suivi des erreurs. Le stockage des photos (`S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
`S3_ENDPOINT` sauf AWS) est exigé en production.

## Conventions

- Identifiants de code en anglais ; commentaires métier et textes d'interface en français.
- Aucun texte d'interface en dur : tout est dans `apps/web/src/i18n/locales/fr.json`.
- Montants en entiers FCFA ; dates métier au format `AAAA-MM-JJ`, fuseau Africa/Dakar.
- Toute donnée qui franchit une frontière (formulaire, API, synchronisation) est validée par zod.
