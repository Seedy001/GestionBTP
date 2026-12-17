# Feuille de route

Ordre de travail de ChantierFacile après la Phase 0, établi le 14 décembre 2026 à partir de
l'analyse du code et d'une recherche sur les logiciels de chantier pros et les règles
sénégalaises. Chaque étape a un ticket GitHub ; les cases à cocher détaillées sont dans le
ticket, ce fichier donne l'ordre et la raison de cet ordre.

Règle générale : **on corrige ce qui existe avant d'ajouter des fonctions**, et on règle les
données personnelles avant la première mise en production.

**Périmètre — décision de Metsan, 15 décembre 2026 : ChantierFacile gère le chantier, pas
toute l'entreprise.** Elle sert à bien tenir un chantier : pointage, avancement, photos,
réserves, planning, journal du jour, matériaux. La paie déclarable (bulletins, cotisations,
déclarations), la comptabilité, les factures et tous les paiements (ouvriers, clients,
fournisseurs) restent au comptable ou aux RH, hors de l'application. Celle-ci leur fournit
des documents tirés du chantier : heures validées avec les retards, état de paie brut,
avancement.

| Étape | Contenu                                                     | Ticket | Ancienne phase |
| ----- | ----------------------------------------------------------- | ------ | -------------- |
| 0     | Fondations (faite)                                          | #1     | Phase 0        |
| 1     | Corriger les fondations (faite)                             | #8     | nouveau        |
| 2     | Écrans, paie conforme, mot de passe oublié, exports (faite) | #2     | Phase 1        |
| 3     | Données personnelles, sécurité et hébergement               | #6     | Phase 6        |
| 4     | Mise en service pilote : exploitation et sauvegardes        | #7     | Avant la prod  |
| 5     | Photos, réserves, planning et journal du jour               | #3     | Phase 2        |
| 6     | Matériaux du chantier : stock, livraisons, demandes         | #4     | Phase 3        |
| 7     | Avancement par lot et page de lecture pour le client        | #5     | Phases 4 et 5  |
| 8     | ~~Paie déclarable et paiement par Wave~~ (retirée)          | #9     | nouveau        |
| 9     | Nom d'utilisateur, règle du mot de passe, blocage           | #10    | nouveau        |

Retirés du périmètre le 15 décembre 2026 : factures, avoirs, facturation électronique,
situations de travaux chiffrées, paiements des clients, dépenses, avances sur salaire, export
SYSCOHADA, bulletins et paiement des ouvriers. Le schéma de la base contient déjà des tables
pour certains de ces sujets (situations, dépenses…) : elles restent en place pour l'instant,
sans écran, et ne sont pas supprimées sans décision.

La décision sur l'hébergement et la démarche auprès de la CDP (étape 3) ne demandent pas de
code : elles peuvent démarrer tout de suite.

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
47), tous modifiables par le patron. Le retard est seulement noté, sans retenue (n° 9). Hors
code : le comptable valide les taux dans les réglages, et un fournisseur SMS ou WhatsApp reste
à choisir avant la production.

## Étape 3 · Données personnelles, sécurité et hébergement (#6)

- Décisions : hébergeur (au Sénégal ou à l'étranger), déclaration ou autorisation CDP,
  notamment pour le numéro de pièce d'identité.
- Code : numéro de pièce seulement si utile, information et consentement des ouvriers, export
  et suppression des données d'une personne, conservation, jetons en cookie `httpOnly` et CSP.
  Code fait sur la branche `etape-3-donnees-perso` (voir
  [DONNEES-PERSONNELLES.md](DONNEES-PERSONNELLES.md)) ; reste la partie liée à l'hébergeur.

**Pourquoi avant la production :** loi 2008-12, amendes de 1 à 100 millions de FCFA, et le
choix de l'hébergeur change les démarches.

## Étape 4 · Mise en service pilote (#7)

- Recette, déploiement automatique depuis `main`, sauvegardes quotidiennes testées, secrets
  sauvegardés à part, suivi des erreurs, alerte si l'API tombe, `ALLOW_REGISTRATION=false`.

**Pourquoi ici :** après les étapes 1 à 3, une première entreprise peut pointer et sortir sa
paie. Un essai réel à ce stade guide les étapes suivantes.

**Fait sans hébergeur (décembre 2026) :** images Docker et `deploy/compose.yml` (HTTPS
automatique, purge quotidienne), déploiement depuis GitHub avec retour arrière, création des
entreprises par l'exploitant, sauvegardes chiffrées hors serveur avec restauration testée,
suivi des erreurs du serveur et des téléphones, alerte si l'API tombe, écran des saisies
refusées. **Reste** une fois l'hébergeur choisi : la liste de
[EXPLOITATION.md](EXPLOITATION.md), partie 7.

## Étape 5 · Photos, réserves, planning et journal du jour (#3)

- Photos sur S3 / MinIO, réserves avec photo avant / après, planning simple par lot avec écart
  d'avancement, notifications des échéances.
- Journal du jour du chantier, tenu par le chef de chantier : météo, effectif présent (repris
  du pointage), travaux faits, incidents, photos du jour. PDF à partager.

**Pourquoi ici :** c'est le quotidien du chef de chantier, juste après le pointage.

**Fait (décembre 2026) :** journal du jour hors ligne et en PDF, photos (réduites sur le
téléphone, envoyées quand le réseau le permet, stockage S3 versionné), réserves avec
photo avant / après, planning par lot avec écart d'avancement, alertes sur « Aujourd'hui ».
**Reste :** l'envoi des alertes par SMS, WhatsApp ou notification, quand un fournisseur sera
choisi (hypothèse n° 61), et le stockage des photos chez l'hébergeur
([EXPLOITATION.md](EXPLOITATION.md), partie 7).

## Étape 6 · Matériaux du chantier : stock, livraisons, demandes (#4)

- Stock des matériaux par chantier, livraisons reçues (bon de livraison en photo), sorties.
- Demande de matériaux du chef de chantier au bureau, avec son suivi (demandée, validée,
  livrée).
- Aucun prix ni paiement fournisseur : quantités seulement.

**Fait (décembre 2026) :** onglet Stock hors ligne par chantier (reste par matériau, stock bas
et stock à recompter signalés sur « Aujourd'hui »), livraison reçue avec fournisseur, numéro
et photo du bon, sorties par lot, comptage, catalogue des matériaux et fournisseurs, demandes
de matériaux du chef de chantier avec validation ou refus du bureau et passage à « livrée »
à l'arrivée des livraisons, données de démonstration. Aucun prix n'est synchronisé
(hypothèses n° 63 à 70).

## Étape 7 · Avancement par lot et page de lecture pour le client (#5)

- Avancement par lot en quantités faites (unité, quantité prévue, quantité faite), sans prix.
- Page de lecture pour le client : avancement, planning, photos choisies, sans montant.
- Retiré : bordereau de prix, situations chiffrées, avenants, factures, avoirs, facturation
  électronique, paiements des clients.

**Fait (décembre 2026) :** unité et quantité prévue par lot, quantité faite relevée hors ligne
par le chef de chantier, avancement et alerte de retard calculés sur les quantités, validation
des relevés par le bureau (« à vérifier » d'abord confirmé), photos choisies pour le client,
PDF de l'avancement, page de lecture du client par lien retirable, sans compte et sans montant
(hypothèses n° 71 à 79). **À confirmer :** montrer ou non le retard au client, durée de vie
des liens.

## Étape 8 · Retirée (#9 fermé)

Décision de Metsan, 15 décembre 2026 : ChantierFacile se concentre sur le chantier. Les
bulletins de paie, les cotisations IPRES / CSS / IPM, les déclarations et le paiement des
ouvriers par Wave restent au comptable ou aux RH, hors de l'application. L'application leur
fournit le pointage et l'état de paie brut (PDF et Excel). L'étape 9 vient après l'étape 7.

## Étape 9 · Nom d'utilisateur et mot de passe plus solide (#10)

Décision de Metsan, 17 décembre 2026 : le wolof et « un même numéro dans plusieurs
entreprises » sont **retirés**. À la place, chaque employé se connecte avec **son propre nom
d'utilisateur**, car un numéro de téléphone est facile à deviner. Le numéro reste sur le compte
comme contact et pour recevoir le code « mot de passe oublié ».

- Connexion par nom d'utilisateur (par exemple `moussa.diop`), unique sur toute la plateforme.
- Comptes existants : un nom tiré de « prénom nom » est donné à chacun, le patron peut le
  changer dans Comptes.
- Règle du mot de passe à la création et à chaque changement : 10 caractères au moins, avec des
  lettres, des chiffres et une majuscule. Un compte dont l'ancien mot de passe ne suit pas la
  règle en choisit un nouveau à sa prochaine connexion.
- Blocage du compte 15 minutes après 5 mots de passe faux, en plus de la limite d'essais par
  minute.
- Retiré : wolof, numéro dans plusieurs entreprises, export comptable SYSCOHADA.
  L'abonnement à ChantierFacile, si l'application est vendue, est une question commerciale à
  part, pas une étape de développement.

**Fait (décembre 2026) :** hypothèses n° 80 à 86 dans [ASSUMPTIONS.md](ASSUMPTIONS.md). Règle
du mot de passe validée par Metsan le 17 décembre, avec la majuscule obligatoire (n° 82).

## Façon de travailler

- Une branche par ticket ou par partie de ticket, fusionnée par pull request quand
  `pnpm lint`, `pnpm test` et `pnpm e2e` passent.
- Chaque nouvelle hypothèse ou décision va dans [ASSUMPTIONS.md](ASSUMPTIONS.md).
- Une étape est finie quand toutes les cases de son ticket sont cochées ; on met alors à jour
  ce fichier et l'état en tête du [README](../README.md).
- Les nouveaux modules suivent le rangement actuel : `apps/api/src/modules/<domaine>` côté
  serveur, `apps/web/src/features/<domaine>` côté application.
