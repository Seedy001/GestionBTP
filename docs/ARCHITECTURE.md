# Architecture de ChantierFacile

État : Phase 0 (fondations). Ce document décrit ce qui est construit, pas ce qui est prévu ;
les choix encore ouverts sont dans [ASSUMPTIONS.md](./ASSUMPTIONS.md).

## Vue d'ensemble

```
Téléphone (PWA React)                                Serveur
┌──────────────────────────────┐                    ┌──────────────────────────┐
│ Écrans                       │                    │ API Fastify              │
│   │ lisent / écrivent        │                    │  ├ auth (JWT + sessions) │
│   ▼                          │   POST /sync/push  │  ├ users (patron)        │
│ SyncClient ──► IndexedDB     │ ─────────────────► │  └ sync (push / pull)    │
│   │            ├ données     │   GET  /sync/pull  │        │                 │
│   │            └ outbox      │ ◄───────────────── │        ▼                 │
│   ▼                          │                    │ PostgreSQL 16 (Prisma)   │
│ Service worker (interface    │                    │ S3 / MinIO (photos)      │
│ en cache, ouverture offline) │                    └──────────────────────────┘
└──────────────────────────────┘
```

Règle de base : **l'écran ne parle jamais au réseau.** Il lit et écrit la base locale ; le
moteur de synchronisation s'occupe du serveur, plus tard, tout seul.

## Dépôt

| Dossier                | Rôle                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| `packages/shared`      | Schémas zod, types, rôles, formats FCFA / dates, protocole de synchro |
| `packages/sync-client` | Base locale Dexie, file d'attente (outbox), moteur push / pull        |
| `apps/api`             | API Fastify, schéma Prisma, migrations, données de démo               |
| `apps/web`             | PWA React (écrans, i18n, service worker), scénarios Playwright        |

Les paquets internes sont consommés en TypeScript source (pas d'étape de build intermédiaire) :
Vite les compile pour le web, tsup les embarque dans le bundle de l'API.

## Synchronisation

### Écriture locale

`SyncClient.create / update / remove` valide la donnée (zod), puis écrit **dans une seule
transaction IndexedDB** la ligne et sa mutation `{mutationId, entity, op, entityId, payload,
baseSeq, clientTimestamp}`. Une modification ne porte que les champs réellement changés.

Tant qu'une mutation n'est jamais partie, les corrections suivantes de la même ligne y sont
regroupées (moins de données en 3G). Dès qu'elle a été envoyée une fois (`sentAt`), elle est
figée : le serveur l'a peut-être appliquée même si sa réponse s'est perdue.

### Push

Le téléphone envoie ses mutations dans l'ordre, par lots de 25. Pour chaque mutation, le serveur
ouvre une transaction :

1. verrouille le compteur de l'entreprise (`sync_state`, `SELECT … FOR UPDATE`) ;
2. cherche `mutationId` dans `sync_mutations` : s'il y est, renvoie le résultat enregistré ;
3. applique la mutation (droits, validation, références, verrous, conflits) ;
4. inscrit la mutation et son résultat dans `sync_mutations`.

Tout est validé ensemble ou pas du tout. Rejouer une mutation ne crée donc jamais de doublon,
que la coupure ait eu lieu avant ou après la validation.

Trois résultats possibles : `applied`, `merged` (doublon logique fusionné, avec l'identifiant de
la ligne conservée) et `rejected` (refus définitif, avec un code). Un refus est lui aussi
enregistré. Une erreur passagère ne produit pas de résultat : le serveur s'arrête, le téléphone
garde la suite et la renverra.

### Pull

`GET /sync/pull?cursor=N` renvoie les lignes dont `server_seq > N`, dans l'ordre, par pages.

`server_seq` vient d'un **compteur par entreprise** incrémenté sous verrou dans la transaction
d'écriture. L'ordre des numéros est donc l'ordre des validations : un téléphone qui a tiré
jusqu'à 120 ne peut pas rater une ligne numérotée 118 validée en retard (défaut classique des
séquences globales). Le pull lit d'abord le compteur et ne renvoie rien au-delà, car les tables
sont lues l'une après l'autre.

À la réception, le téléphone part de la version serveur puis **rejoue par-dessus ses mutations
en attente** : un pull n'écrase jamais une saisie locale non confirmée. Les lignes de la page et
le nouveau curseur sont enregistrés dans la même transaction.

### Conflits

| Cas                                                              | Règle                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Données modifiables (chantier, lot, ouvrier)                     | Dernière écriture gagnante **champ par champ**. « Dernière » = dernière arrivée au serveur.                                                                                                |
| Doublon logique (même ouvrier, même chantier, même jour)         | Fusion déterministe : la première ligne arrivée garde son identifiant, le statut est celui de la dernière saisie, les heures sup prennent le maximum, la ligne est marquée « à vérifier ». |
| Élément verrouillé (pointage validé ; paie, situation plus tard) | Refus (`locked`) sauf patron ou conducteur de travaux, avec trace avant / après dans `audit_log`.                                                                                          |
| Suppression                                                      | Logique (`deleted_at`), propagée par le pull. Ressaisir une clé supprimée réactive la ligne.                                                                                               |

### Aucune perte de données

- Échec réseau ou serveur : rien n'est supprimé, l'état passe en erreur, les essais s'espacent
  (5 s → 5 min) et reprennent au retour du réseau ou au premier plan.
- Refus définitif : la mutation reste dans la file avec son motif, visible dans « Plus », et peut
  être renvoyée.
- Changement de compte : refusé tant que la file n'est pas vide.
- Export JSON de la file depuis « Plus » pour le support.

### Photos

Une photo a deux parties. Sa **fiche** (chantier, lot, journal ou réserve, légende, heure de
prise de vue) est une ligne synchronisée comme les autres. Son **fichier** est écrit sur le
téléphone dans la même transaction (table `photoFile`), puis envoyé à part par
`PUT /photos/:id/file`, seulement après que le serveur a accepté la fiche : le serveur stocke
le fichier (`<entreprise>/<chantier>/<photo>.jpg`) et passe la fiche à « envoyée ». Les autres
téléphones téléchargent le fichier à l'affichage (`GET /photos/:id/file`) et le gardent en
cache. Les rattachements d'une photo sont des références souples : ils suivent la ligne
conservée quand un journal ou une réserve a été fusionné.

## Sécurité

- **Mots de passe** : argon2id. Réponse identique pour un numéro inconnu et un mauvais mot de passe.
- **Sessions** : jeton d'accès JWT de 15 min + jeton de rafraîchissement de 30 jours dont seule
  l'empreinte SHA-256 est stockée. Le jeton d'accès porte l'identifiant de sa session, relue à
  chaque requête : fermer une session à distance coupe l'accès immédiatement. Le jeton de
  rafraîchissement voyage dans un cookie `httpOnly`, `SameSite=Strict` (`Secure` en
  production), jamais dans le corps des réponses ; le jeton d'accès reste en mémoire. Une
  faille XSS ne peut donc pas emporter la session.
- **CSP** : l'application interdit les scripts en ligne et ceux d'autres sites (balise posée au
  build, `apps/web/csp.ts`) ; l'API répond avec `default-src 'none'; frame-ancestors 'none'`.
- **Rôles** : vérifiés côté serveur sur chaque route et chaque mutation.
- **Isolation entre entreprises** : `company_id` vient toujours du compte authentifié, jamais de
  la requête. Chaque référence (chantier, ouvrier, lot) est vérifiée dans la même entreprise.
- **Montants** : le serveur retire les champs monétaires des données envoyées au chef de
  chantier ; ils n'existent pas sur son téléphone. La sérialisation fonctionne par liste blanche.
- **Pas de numéro de pièce d'identité** : l'application ne le demande ni ne le garde
  (décision du 14 décembre 2026, voir [DONNEES-PERSONNELLES.md](DONNEES-PERSONNELLES.md)).
- **Divers** : limitation de débit (plus stricte sur la connexion), en-têtes Helmet, CORS
  restreint, en-têtes d'authentification masqués dans les logs, refus de démarrer en production
  avec les secrets d'exemple.

## Sauvegardes (à mettre en place avant la production)

PostgreSQL contient toutes les données métier ; le stockage S3 contient les fichiers des photos
(versionné, voir EXPLOITATION.md).

- Base : sauvegarde quotidienne (`pg_dump -Fc`) conservée 30 jours hors du serveur, plus
  archivage continu des journaux (WAL) si l'hébergeur le propose. Tester une restauration
  chaque trimestre.
- Photos : activer le versionnage du bucket.
- Le secret `JWT_SECRET` se sauvegarde à part, hors de la base.

## Tests

| Niveau                                  | Où                               | Ce qui est couvert                                                                          |
| --------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------- |
| Unitaires                               | `packages/shared`                | Formats FCFA / dates, UUID v7, téléphone, schémas                                           |
| Moteur client (IndexedDB simulé)        | `packages/sync-client`           | Outbox, regroupement, coupures, reprise, refus, fusion, changement de compte                |
| API (PostgreSQL réel, supertest)        | `apps/api/test/auth`, `sync`     | Authentification, rôles, isolation, idempotence, concurrence, conflits, verrous, pagination |
| Client réel contre API réelle           | `apps/api/test/sync.e2e.test.ts` | Scénarios terrain complets avec pannes réseau                                               |
| Navigateur (Playwright, service worker) | `apps/web/e2e`                   | Pointage hors ligne, fermeture, retour du réseau, réponse perdue                            |
