# Feuille de route

Ordre de travail de ChantierFacile après la Phase 0, établi le 14 décembre 2026 à partir de
l'analyse du code et d'une recherche sur les logiciels de chantier pros et les règles
sénégalaises. Chaque étape a un ticket GitHub ; les cases à cocher détaillées sont dans le
ticket, ce fichier donne l'ordre et la raison de cet ordre.

Règle générale : **on corrige ce qui existe avant d'ajouter des fonctions**, et on règle les
données personnelles avant la première mise en production.

| Étape | Contenu                                                     | Ticket | Ancienne phase |
| ----- | ----------------------------------------------------------- | ------ | -------------- |
| 0     | Fondations (faite)                                          | #1     | Phase 0        |
| 1     | Corriger les fondations (faite)                             | #8     | nouveau        |
| 2     | Écrans, paie conforme, mot de passe oublié, exports (faite) | #2     | Phase 1        |
| 3     | Données personnelles, sécurité et hébergement               | #6     | Phase 6        |
| 4     | Mise en service pilote : exploitation et sauvegardes        | #7     | Avant la prod  |
| 5     | Photos, réserves et planning                                | #3     | Phase 2        |
| 6     | Stock et livraisons                                         | #4     | Phase 3        |
| 7     | Bordereau, situations, avenants, factures conformes         | #5     | Phases 4 et 5  |
| 8     | ~~Paie déclarable et paiement par Wave~~ (retirée)          | #9     | nouveau        |
| 9     | Plus tard                                                   | #10    | nouveau        |

La décision sur l'hébergement et la démarche auprès de la CDP (étape 3) ne demandent pas de
code : elles peuvent démarrer tout de suite, en parallèle des étapes 1 et 2.

## Étape 1 · Corriger les fondations (#8)

- Le chef de chantier ne peut pointer et ne reçoit que les chantiers où il est affecté
  (aujourd'hui seul le rôle est vérifié dans `apps/api/src/modules/sync/push.ts`).
- Stockage persistant demandé au téléphone, état affiché dans « Plus », alerte si une saisie
  attend depuis plus de 24 h.
- Route et écran de validation des pointages (`validatedAt` n'est jamais posé aujourd'hui),
  traitement des lignes « à vérifier » (tranche l'hypothèse n° 10).
- Annulation d'une modification refusée par le serveur.
- Limite de connexions par appareil plutôt que par adresse IP ; le renouvellement de session
  refuse une entreprise supprimée.

**Pourquoi d'abord :** la paie et les exports vont s'appuyer sur les pointages. Un pointage
fait sur le mauvais chantier, effacé par le navigateur ou jamais validé fausse toute la suite.

## Étape 2 · Phase 1 élargie (#2)

- Écrans des chantiers, des ouvriers et des comptes.
- Paie : grille d'heures supplémentaires paramétrable (tranches, nuit, dimanche, férié),
  calcul à la semaine, jours fériés, effet du « retard », verrou de la paie validée, alerte
  sous le SMIG. Les taux sont à confirmer dans le Code du travail et la convention du BTP.
- Mot de passe oublié par code SMS ou WhatsApp.
- Premiers exports : feuille de pointage et état de paie en PDF et Excel, partage WhatsApp.

**Pourquoi ensuite :** c'est ce qui rend l'application utilisable au quotidien.

**Fait :** taux par défaut et sources dans [ASSUMPTIONS.md](ASSUMPTIONS.md) (n° 9, 10 et 30 à
47), tous modifiables par le patron. Restent à décider hors code : la validation des taux par
le comptable ou l'inspection du travail, et le choix d'un fournisseur SMS ou WhatsApp.

## Étape 3 · Données personnelles, sécurité et hébergement (#6)

- Décisions : hébergeur (au Sénégal ou à l'étranger), déclaration ou autorisation CDP,
  notamment pour le numéro de pièce d'identité.
- Code : numéro de pièce seulement si utile, information et consentement des ouvriers, export
  et suppression des données d'une personne, conservation, jetons en cookie `httpOnly` et CSP.

**Pourquoi avant la production :** loi 2008-12, amendes de 1 à 100 millions de FCFA, et le
choix de l'hébergeur change les démarches.

## Étape 4 · Mise en service pilote (#7)

- Recette, déploiement automatique depuis `main`, sauvegardes quotidiennes testées, secrets
  sauvegardés à part, suivi des erreurs, alerte si l'API tombe, `ALLOW_REGISTRATION=false`.

**Pourquoi ici :** après les étapes 1 à 3, une première entreprise peut pointer et sortir sa
paie. Un essai réel à ce stade guide les étapes suivantes.

## Étape 5 · Photos, réserves et planning (#3)

- Photos sur S3 / MinIO, réserves avec photo avant / après, planning simple par lot avec écart
  d'avancement, notifications des échéances.

## Étape 6 · Stock et livraisons (#4)

- Tables de stock et de livraisons branchées à la synchronisation, données de démonstration.

## Étape 7 · Bordereau, situations, avenants, factures (#5)

- Bordereau de prix sous chaque lot, situations par quantités, avenants, factures numérotées
  et non modifiables (correction par avoir), données prêtes pour la facturation électronique
  (loi 2025-02), PDF et partage, liens de lecture pour le client.

**Pourquoi ici :** c'est le cœur d'un logiciel BTP pro, mais il s'appuie sur la paie, le
planning et le stock pour suivre la rentabilité.

## Étape 8 · Retirée (#9 fermé)

Décision de Metsan, 15 décembre 2026 : ChantierFacile se concentre sur le chantier. Les
bulletins de paie, les cotisations IPRES / CSS / IPM, les déclarations et le paiement des
ouvriers par Wave restent au comptable ou aux RH, hors de l'application. L'application leur
fournit le pointage et l'état de paie brut (PDF et Excel). L'étape 9 vient après l'étape 7.

## Étape 9 · Plus tard (#10)

- Un numéro dans plusieurs entreprises, export comptable SYSCOHADA, abonnement, autres langues.

## Façon de travailler

- Une branche par ticket ou par partie de ticket, fusionnée par pull request quand
  `pnpm lint`, `pnpm test` et `pnpm e2e` passent.
- Chaque nouvelle hypothèse ou décision va dans [ASSUMPTIONS.md](ASSUMPTIONS.md).
- Une étape est finie quand toutes les cases de son ticket sont cochées ; on met alors à jour
  ce fichier et l'état en tête du [README](../README.md).
- Les nouveaux modules suivent le rangement actuel : `apps/api/src/modules/<domaine>` côté
  serveur, `apps/web/src/features/<domaine>` côté application.
