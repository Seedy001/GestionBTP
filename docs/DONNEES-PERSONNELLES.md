# Données personnelles (étape 3)

Ce que ChantierFacile garde sur les personnes, et comment l'application applique la loi
sénégalaise n° 2008-12 du 25 janvier 2008 sur la protection des données à caractère personnel.
Ce document décrit le code ; il ne remplace pas l'avis d'un juriste ni la démarche auprès de la
Commission de protection des données personnelles (CDP), qui restent à faire avant la mise en
production (voir « Ce qui dépend de l'hébergeur » plus bas).

## Les personnes concernées

| Personne                                                 | Ce qui est gardé                                                                                                                                                                                          | Pourquoi                                                  |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Compte (patron, conducteur, chef de chantier, comptable) | nom, nom d'utilisateur (identifiant de connexion), téléphone (contact et code « mot de passe oublié »), e-mail facultatif, rôle, chantiers affectés, sessions (appareil et dates), journal de ses actions | se connecter, savoir qui a fait quoi                      |
| Ouvrier                                                  | nom, téléphone facultatif, poste, mode de paie et taux, chantiers, pointages (présence, heures sup, minutes de retard), paies, avances                                                                    | tenir le pointage et préparer la paie remise au comptable |

**Pas de numéro de pièce d'identité** (décision de Metsan, 14 décembre 2026). La colonne
`workers.id_number_encrypted` et la clé de chiffrement `FIELD_ENCRYPTION_KEY` ont été retirées
(migration `20261215200000_etape3_sans_numero_piece`). Sans cette donnée, une déclaration
normale auprès de la CDP suffit si l'hébergement reste au Sénégal.

## Information

- **Comptes.** Après la connexion, la note « Vos données personnelles » s'affiche une fois.
  « J'ai lu » enregistre la version lue et la date (`users.privacy_notice_version`,
  `users.privacy_accepted_at`, entrée `privacy.notice_accepted` au journal). « Lire plus tard »
  ne bloque jamais le travail : la note revient au prochain lancement. Quand le texte change,
  on augmente `PRIVACY_NOTICE_VERSION` (`packages/shared/src/privacy.ts`) et la note réapparaît
  pour tout le monde. La note se relit dans « Plus » → « Mes données ».
- **Ouvriers.** La base légale retenue est l'**exécution du contrat de travail et les
  obligations de l'employeur**, pas le consentement : un ouvrier ne peut pas refuser d'être
  pointé. La loi demande alors de l'**informer**. La fiche de l'ouvrier porte une case
  « L'ouvrier a été informé » qui enregistre la date (`workers.informed_at`, synchronisée hors
  ligne) ; la note à lire ou remettre est dans « Plus » → « Mes données » → « Note
  d'information pour les ouvriers ». La liste des ouvriers signale ceux qui ne sont pas encore
  informés.
- **Photos (étape 5).** Une photo où l'on reconnaît un ouvrier est une donnée personnelle. Le
  recueil du consentement pour les photos de personnes sera traité avec les photos.
- **Page du client (étape 7).** Le client qui ouvre le lien voit le nom de l'entreprise, le
  chantier et son adresse, l'avancement validé et les photos que le bureau a choisies. Aucun
  nom d'ouvrier, aucun montant, aucune note du chef de chantier. Avant de montrer une photo au
  client, le bureau vérifie qu'on n'y reconnaît pas un ouvrier qui n'en a pas été informé.
  Le serveur note seulement la date de la dernière visite de chaque lien (pas d'adresse IP
  gardée par l'application), et ne garde du lien que son empreinte.

## Droit d'accès : export

Fichier JSON téléchargé (ou partagé) depuis le téléphone, en ligne seulement :

| Export               | Qui                           | Route                             |
| -------------------- | ----------------------------- | --------------------------------- |
| Mes données          | chaque compte, pour lui-même  | `GET /privacy/me/export`          |
| Données d'un compte  | patron                        | `GET /privacy/users/:id/export`   |
| Données d'un ouvrier | patron, conducteur, comptable | `GET /privacy/workers/:id/export` |

L'export ne contient jamais d'empreinte de mot de passe ni de jeton. Les montants d'un ouvrier
n'y figurent que pour les rôles qui voient les montants. Chaque export de la personne d'un
autre est noté au journal.

## Droit de suppression : effacement

Réservé au **patron**, en ligne, avec confirmation. **Effacer, c'est anonymiser** : les
pointages validés et les paies clôturées restent, car l'entreprise doit garder ses documents de
paie (et le comptable en a besoin), mais plus rien n'y permet de retrouver la personne.

- **Ouvrier** (`POST /privacy/workers/:id/erase`) : nom remplacé par « Ouvrier effacé XXXX »,
  téléphone et date d'information effacés, fiche retirée des listes, affectations retirées, motif
  des avances effacé. Les copies gardées pour la synchronisation et le journal (`sync_mutations`,
  `audit_log`) sont vidées. Les téléphones reçoivent l'effacement à la synchronisation suivante ;
  une modification envoyée plus tard par un téléphone hors ligne n'est plus enregistrée.
  **Refusé tant qu'il reste des pointages non validés** : il faut les valider ou les supprimer
  d'abord, pour ne pas fausser la paie en cours.
- **Compte** (`POST /privacy/users/:id/erase`) : nom remplacé par « Compte effacé »,
  nom d'utilisateur et téléphone libérés (ils peuvent servir à un nouveau compte), e-mail et mot de passe effacés, toutes
  les sessions fermées, affectations retirées. Ses saisies restent, sans son nom. Le patron ne
  peut pas effacer son propre compte : la fermeture de l'entreprise se traite hors de
  l'application.

Le droit de **rectification** passe par les écrans existants (fiche ouvrier, comptes).

## Durées de conservation

- Codes « mot de passe oublié » : supprimés un jour après leur expiration.
- Sessions fermées ou expirées : supprimées après 90 jours.
- Les deux se purgent avec `pnpm --filter @chantier/api privacy:purge`, à lancer chaque jour
  par l'hébergeur (tâche planifiée).
- Données des ouvriers et des comptes : tant que la personne travaille avec l'entreprise, puis
  le temps de conservation des documents de paie. La norme simplifiée de la CDP sur la gestion
  du personnel fixe un maximum ; la durée exacte et l'effacement automatique après départ sont à
  valider avec le comptable (voir [ASSUMPTIONS.md](ASSUMPTIONS.md), point 8).

## Sécurité de la session et du navigateur

- **Session** : le jeton de rafraîchissement est dans le cookie `cf_refresh` (`HttpOnly`,
  `SameSite=Strict`, `Path=/`, `Secure` en production), posé à la connexion et à chaque
  renouvellement, effacé à la déconnexion ou quand la session est refusée. Il n'apparaît plus
  dans le corps des réponses ni dans le stockage du téléphone. Le jeton d'accès (15 minutes)
  reste en mémoire ; après un redémarrage, l'application le redemande avec le cookie.
  Les téléphones qui avaient gardé l'ancien jeton l'envoient une dernière fois, puis l'oublient.
- **CSP** : voir `apps/web/csp.ts` (scripts, styles, polices et connexions limités à
  l'application elle-même) et `apps/api/src/app.ts` (l'API n'autorise rien).

## Ce qui dépend de l'hébergeur

À faire une fois l'hébergeur choisi, sans changer le code :

1. Compléter la rubrique « Où elles sont gardées » des deux notes (`privacy.account.hosting` et
   `privacy.worker.hosting` dans `apps/web/src/i18n/locales/fr.json`) avec le nom et le pays de
   l'hébergeur, puis augmenter `PRIVACY_NOTICE_VERSION`.
2. Déclaration auprès de la CDP (ou autorisation si les données partent hors du Sénégal).
3. ~~Tâche planifiée quotidienne pour `privacy:purge`.~~ Fait à l'étape 4 : service `purge`
   de `deploy/compose.yml`.
4. ~~Proxy inverse~~ Fait à l'étape 4 : Caddy (`deploy/Caddyfile`) sert l'API sous `/api` sur
   le même domaine, en HTTPS, avec la politique de l'application en en-tête HTTP et
   `frame-ancestors 'none'`.
5. Sauvegardes : elles contiennent les données d'avant un effacement. Elles sont gardées
   **30 jours** (étape 4, [EXPLOITATION.md](EXPLOITATION.md)) : à écrire dans la note, avec
   le lieu du stockage externe une fois choisi.
6. Suivi des erreurs : si Sentry (hors du Sénégal) est retenu plutôt que GlitchTip hébergé
   avec l'application, le citer dans la note. Il ne reçoit aucune donnée saisie, ni nom, ni
   adresse IP.
