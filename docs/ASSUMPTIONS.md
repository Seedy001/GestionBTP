# Hypothèses et points à valider

Les « Phases » citées ici renvoient à l'ancien découpage. Le nouvel ordre de travail, et la
correspondance phase → étape, est dans [ROADMAP.md](ROADMAP.md).

Chaque hypothèse faite faute d'information est notée ici. Statuts : **À VALIDER** (attend une
décision métier ou juridique), **DÉCISION** (choix technique assumé, révisable).

## Règles métier, légales et fiscales — À VALIDER

Aucune de ces valeurs n'est codée en dur : ce sont des paramètres de l'entreprise
(`companies`, `packages/shared/src/settings.ts`).

| #   | Paramètre                             | Valeur par défaut  | À valider avec                                              |
| --- | ------------------------------------- | ------------------ | ----------------------------------------------------------- |
| 1   | TVA (hors périmètre, voir plus bas)   | 18 %               | Comptable (exonérations éventuelles selon le marché)        |
| 2   | Retenue de garantie (hors périmètre)  | 5 %                | Contrats types de l'entreprise (5 % et 10 % se rencontrent) |
| 3   | Avance de démarrage (hors périmètre)  | 0 %                | Contrats                                                    |
| 4   | Majoration des heures supplémentaires | grille, voir n° 30 | Comptable, inspection du travail (voir n° 30 à 36)          |
| 5   | Heures par journée de travail         | 8 h                | Usage de l'entreprise                                       |
| 6   | Période de paie                       | 7 jours            | Usage de l'entreprise (semaine ou quinzaine)                |
| 7   | Seuil d'alerte budget / avancement    | 10 points          | Gérant                                                      |

Les paramètres 1 à 3 servaient aux situations et aux factures, retirées du périmètre le
15 décembre 2026 (décision de Metsan : l'application gère le chantier ; factures, comptabilité
et paiements restent au comptable ou aux RH, voir [ROADMAP.md](ROADMAP.md)). Ils restent
dans les réglages sans être utilisés.

8. **Données personnelles — étape 3.** Plus de numéro de pièce d'identité (décision de
   Metsan, 14 décembre 2026). Information des comptes (note à lire après la connexion) et des
   ouvriers (case « informé » sur la fiche), export et effacement d'une personne, purge des
   codes et sessions expirés : voir [DONNEES-PERSONNELLES.md](DONNEES-PERSONNELLES.md).
   À valider : (a) effacer = anonymiser, en gardant pointages validés et paies sans le nom ;
   (b) l'effacement d'un ouvrier est refusé tant qu'il a des pointages non validés ; (c) base
   légale des ouvriers = contrat de travail (information, pas consentement) ; (d) durée de
   conservation après le départ d'un ouvrier (pas d'effacement automatique pour l'instant). La
   conformité reste à vérifier avec un juriste ou la CDP avant la mise en production.
9. **Statut « retard » — DÉCISION (Metsan, 15 décembre 2026).** L'application ne retire rien de
   la paie : une journée « retard » est payée comme une journée complète. Le chef de chantier
   note seulement que l'ouvrier est arrivé en retard et de combien de minutes (`lateMinutes`,
   facultatif). La durée apparaît sur la fiche de pointage (R15' = 15 minutes), sur l'écran de
   paie et sur l'état de paie (colonne « Retards ») ; c'est le comptable ou les RH qui décident
   d'une éventuelle retenue, hors de l'application. L'application se concentre sur le chantier.
   Le réglage « heures retirées pour un retard » de l'étape 2 est supprimé ; une grille déjà
   enregistrée qui le contenait reste lisible, sans retenue.
10. **Fusion de deux pointages contradictoires — DÉCISION (Metsan, 14 décembre 2026).** Le
    statut retenu est celui de la dernière saisie arrivée ; les heures sup et les heures de nuit
    prennent le maximum (la nuit jamais au-delà des heures sup) ; la ligne est marquée « à
    vérifier ». Une ligne « à vérifier » bloque la validation de sa période
    (`409 needs_review`) tant que le conducteur de travaux ou le patron ne l'a pas confirmée
    (« Le pointage est juste ») ou corrigée puis confirmée. La clôture de paie n'accepte que des
    pointages validés : une ligne contradictoire ne part donc jamais en paie sans qu'un
    responsable ait tranché.

## Choix techniques — DÉCISION

11. **Versions.** Node 22 LTS (Node 20 est en fin de vie), Prisma 7 avec adaptateur `pg`,
    TypeScript 5.9, Vite 7, Vitest 3, React 18, Tailwind 4, zod 4. TypeScript 7 et Vite 8,
    très récents, seront évalués plus tard.
12. **« Dernière écriture » = dernière arrivée au serveur**, pas l'horloge du téléphone.
    `clientTimestamp` et `baseSeq` sont conservés dans `sync_mutations` pour le diagnostic.
13. **Périmètre de synchronisation (étape 1).** Le chef de chantier ne reçoit et n'écrit que
    les chantiers où il est affecté (`project_members`), avec leurs lots, affectations,
    pointages et les ouvriers qui y sont ou y ont été affectés (un ouvrier retiré reste visible
    pour l'historique). Toute écriture hors de ses chantiers est refusée (`forbidden`). Le patron,
    le conducteur de travaux et le comptable gardent toute l'entreprise (montants masqués selon
    le rôle). Le pull renvoie une empreinte du périmètre (`scope`) ; quand elle change (nouvelle
    affectation ou affectation retirée), le téléphone efface les lignes qui n'ont pas de saisie
    en attente et repart du début. Effet de la mise à jour : chaque téléphone déjà utilisé refait
    une synchronisation complète une fois (aucune empreinte enregistrée).
14. **Rôle client (viewer).** Il ne se connecte pas à l'application : il consulte un lien de
    lecture envoyé par l'entreprise (étape 7, hypothèses n° 75 à 79).
15. **Pas de rotation du jeton de rafraîchissement.** Sur un réseau instable, une réponse perdue
    pendant la rotation déconnecterait l'utilisateur à tort. En contrepartie : expiration
    glissante, jeton lié à l'appareil, révocation immédiate.
16. **Session en cookie `httpOnly` — étape 3.** Le jeton de rafraîchissement n'est plus dans
    `localStorage` : il vit dans le cookie `cf_refresh` (`HttpOnly`, `SameSite=Strict`,
    `Secure` en production), et le jeton d'accès reste en mémoire. Conséquence : **l'API doit
    être servie sur la même origine que l'application** (`/api` derrière le proxy, comme en
    développement). Transition : le serveur accepte encore un jeton envoyé dans le corps (anciens
    téléphones) ; à retirer avant la mise en service pilote (étape 4). Politique CSP stricte
    posée au build ; voir [DONNEES-PERSONNELLES.md](DONNEES-PERSONNELLES.md).
17. **`created_at` = heure d'arrivée au serveur.** L'heure de saisie sur le téléphone est dans
    `sync_mutations.client_timestamp`.
18. **Montants en `BIGINT`**, convertis en nombres JavaScript (exacts jusqu'à 9 × 10¹⁵ FCFA).
19. **Espaces insécables** dans les montants (« 1 250 000 FCFA ») pour éviter les coupures de ligne.
20. **Téléphone = identifiant unique sur toute la plateforme.** Remplacée à l'étape 9 : on se
    connecte avec un nom d'utilisateur (n° 80). Le numéro reste unique (un compte par numéro),
    comme contact et pour le code « mot de passe oublié ».
21. **Table `project_workers`** ajoutée au modèle demandé : nécessaire pour savoir quels ouvriers
    afficher sur le pointage d'un chantier.
22. **Références vers les photos sans clé étrangère** : l'enregistrement métier ne doit pas
    dépendre de l'arrivée de la photo.
23. **Inscription ouverte** (`POST /auth/register`) activable par `ALLOW_REGISTRATION` ; à
    désactiver en production tant qu'il n'y a pas de parcours d'inscription contrôlé.
24. **Migration initiale.** Générée par le moteur de schéma officiel de Prisma (variante
    WebAssembly), car le binaire n'était pas téléchargeable depuis l'environnement de
    développement. Son contenu est identique à celui de `prisma migrate dev`.

25. **Limites de débit (étape 1).** Connexion : 10 essais par minute par nom d'utilisateur
    (numéro avant l'étape 9) **et** adresse IP, plus le blocage du compte de l'étape 9 (n° 84) (plusieurs ouvriers derrière la même box ne se bloquent pas entre eux). Renouvellement de
    session : 10 par minute, comptés par jeton, donc par appareil. Inscription : par adresse IP. Les limites
    sont gardées en mémoire du serveur : avec plusieurs serveurs, il faudra un stockage partagé
    (Redis) — à prévoir à l'étape 6.
26. **Entreprise supprimée.** Ses sessions sont refusées partout (`session_expired`), au
    renouvellement comme sur chaque appel.
27. **Annulation d'une modification refusée.** Le téléphone relit la version serveur de la ligne
    (`POST /sync/fetch`, même périmètre et même masquage des montants que le pull) puis la
    réapplique en gardant les autres saisies encore en attente. Si la ligne n'existe pas sur le
    serveur (création refusée), elle disparaît du téléphone avec ses corrections. Sans réseau,
    rien ne change et l'utilisateur est prévenu.
28. **Validation des pointages.** Réservée au patron et au conducteur de travaux, en ligne
    uniquement, au jour ou à la semaine (lundi → dimanche), 31 jours au plus par appel. Chaque
    validation est tracée dans le journal d'audit. Revalider une période déjà validée ne change
    rien.
29. **Alerte des saisies non envoyées.** Au-delà de 24 h d'attente, un bandeau apparaît sous
    l'indicateur de synchronisation et « Plus » indique depuis quand. Le délai est mesuré depuis
    la première saisie mise en file sur le téléphone.

## Paie des ouvriers (étape 2) — À VALIDER

Sources consultées : Code du travail (loi n° 97-17, art. L.135 : 40 heures par semaine),
décret n° 70-184 du 20 février 1970, convention collective nationale interprofessionnelle de
2019 (art. 26 et 49), arrêté du 1er juillet 2023 sur le SMIG, protocole BTP de 2006 sur les
salaires minimums. Ces textes n'ont pas été relus par un juriste : chaque taux est un paramètre
de l'entreprise (« Plus » → « Entreprise et paie »), à confirmer avec le comptable ou
l'inspection du travail.

30. **Grille des heures supplémentaires (par défaut).** Au-delà de 40 h dans la semaine
    (lundi → samedi) : +15 % de la 41e à la 48e heure, +40 % au-delà ; heures sup de nuit
    +60 % ; heures du dimanche +60 % de jour, +100 % de nuit ; heures d'un jour férié +100 %
    de jour comme de nuit. Jusqu'à 5 tranches, modifiables. Une paie clôturée garde la grille
    de sa clôture : changer la grille ne modifie pas les paies passées.
31. **Seuil des 40 h compté par chantier.** Un ouvrier qui travaille sur deux chantiers la même
    semaine a deux calculs séparés. À revoir si ce cas est fréquent.
32. **Semaines coupées.** Les heures d'une semaine coupée par le début ou la fin de la période
    ne sont comptées que pour les jours de la période. Avec la période de 7 jours (lundi →
    dimanche) proposée par défaut, le cas ne se présente pas ; à éviter avec une quinzaine qui
    ne commence pas un lundi.
33. **Heures de nuit.** Le pointage donne la part des heures supplémentaires faite de nuit ; la
    plage horaire (22 h → 5 h ou 21 h → 5 h selon les textes) n'est pas contrôlée. La prime de
    panier de nuit n'est pas gérée.
34. **Jours fériés non travaillés.** Ils ne sont pas payés automatiquement aux journaliers. Le
    1er mai est un jour chômé et payé pour les salariés : à confirmer pour les journaliers du
    chantier. Les fêtes à date fixe, Pâques, l'Ascension et la Pentecôte s'ajoutent d'un appui ;
    les fêtes musulmanes (Tamkharit, Magal, Maouloud, Korité, Tabaski) suivent la lune et sont
    saisies à la main chaque année.
35. **SMIG.** 371 FCFA de l'heure depuis le 1er juillet 2023. Un ouvrier dont le taux
    journalier divisé par les heures de la journée est en dessous est signalé (liste des
    ouvriers, fiche, paie). Le protocole BTP de 2006 fixe des minimums par catégorie, dont le
    premier est sous le SMIG : c'est le SMIG qui s'applique.
36. **Payé à la tâche, au mois.** Les tâcherons ne sont pas calculés au pointage (« à la
    tâche » sur l'état de paie). Un ouvrier « mensuel » est calculé avec son taux journalier,
    comme un journalier.
37. **Montant brut seulement.** Ni avance, ni retenue, ni cotisation : `net = brut`. Avances
    sur salaire et dépenses sont hors périmètre (décision de Metsan, 15 décembre 2026). Bulletins de paie,
    cotisations, déclarations et paiement par Wave ne sont pas prévus : l'étape 8 du ROADMAP a
    été retirée (décision de Metsan, 15 décembre 2026), le comptable ou les RH s'en chargent.
38. **Qui clôture.** Patron, conducteur de travaux et comptable (les profils qui voient les
    montants) voient et clôturent la paie. La clôture refuse une période qui contient un
    pointage non validé (`409 not_validated`) ou qui chevauche une paie clôturée
    (`409 period_overlap`). 31 jours au plus.
39. **Verrou.** Une fois la paie clôturée, plus personne ne peut créer, modifier ou supprimer un
    pointage de ces jours sur ce chantier, même le patron : la synchronisation le refuse
    (« paie clôturée »).
40. **Réouverture.** Réservée au patron, impossible pour une paie marquée payée. La paie est
    supprimée logiquement (gardée en base) et l'opération est tracée dans le journal d'audit
    avec les montants d'avant.

## Choix techniques de l'étape 2 — DÉCISION

41. **Mot de passe oublié.** Code à 6 chiffres envoyé par SMS ou WhatsApp, valable 10 minutes,
    5 essais au plus, un code à la fois, 60 secondes entre deux demandes et 5 par heure et par
    compte. Le serveur répond de la même façon que le compte existe ou non (depuis l'étape 9, on
    donne son nom d'utilisateur, n° 85). Le code est gardé
    haché (HMAC). Un changement réussi ferme toutes les sessions du compte. Demandes, blocages
    et changements sont tracés dans le journal d'audit.
42. **Fournisseur SMS / WhatsApp.** L'envoi passe par une interface (`OtpSender`). Seuls deux
    fournisseurs existent : `console` (le code est écrit dans les journaux du serveur, pour le
    développement) et `disabled`. Le serveur refuse de démarrer en production avec `console`.
    Le choix d'un vrai fournisseur (Orange, Twilio, WhatsApp Business…) et son coût restent à
    décider ; tant qu'il n'y en a pas, le patron change le mot de passe dans « Comptes ».
43. **Logo dans la base.** Le logo de l'en-tête est réduit sur le téléphone (300 px au plus,
    200 Ko au plus) et gardé dans la table `companies` : pas besoin du stockage de fichiers
    avant les photos.
44. **Exports produits par le serveur.** PDF avec les polices standard (pas de police à
    embarquer, fichiers légers) ; les lettres hors de l'alphabet latin courant sont remplacées
    (lettre sans accent, sinon « ? »). Excel : nombres en nombres, montants au format FCFA. La
    fiche de pointage n'a aucun montant : le chef de chantier peut l'éditer pour ses chantiers.
    L'état de paie (paie clôturée) a une colonne d'émargement pour la signature des ouvriers.
45. **Partage.** Le bouton « Partager » ouvre la feuille de partage du téléphone (WhatsApp y
    figure) ; sur ordinateur ou si le navigateur ne sait pas partager un fichier, le document est
    téléchargé.
46. **Rattrapage du pointage.** Le pointage d'un jour passé est possible jusqu'à 14 jours en
    arrière depuis le téléphone, tant que le jour n'est ni validé ni dans une paie clôturée.
47. **Liste des comptes.** Le conducteur de travaux peut lire la liste des comptes (pour choisir
    les chefs de chantier d'un chantier) ; seul le patron les crée et les modifie.

## Choix techniques de l'étape 4 — DÉCISION

Mode d'emploi complet : [EXPLOITATION.md](EXPLOITATION.md).

48. **Déploiement sans hébergeur choisi.** Un serveur Linux avec Docker suffit : images
    construites par GitHub (registre `ghcr.io`), `docker compose` sur le serveur, Caddy pour le
    HTTPS automatique et `/api` sur le même domaine. Le déploiement automatique reste éteint
    (`DEPLOY_ENABLED`) tant que le serveur n'existe pas. `main` part en recette ; la
    production se lance à la main et attend l'accord de Metsan (environnement GitHub protégé).
49. **Retour arrière.** `deploy.sh` revient seul à la version précédente si l'API ne répond pas
    en 3 minutes. Les migrations ne sont pas défaites : une sauvegarde est faite juste avant
    chaque déploiement pour ce cas.
50. **Entreprises créées par l'exploitant.** `ALLOW_REGISTRATION=true` est refusé en
    production ; la commande `create-company` crée l'entreprise et son patron (journal
    d'audit `company.created_by_operator`).
51. **Sauvegardes.** `pg_dump` chaque nuit, vérifié, gardé 30 jours sur le serveur et copié
    chiffré (age) hors du serveur ; la clé privée n'est jamais sur le serveur. Restauration
    testée automatiquement chaque dimanche et dans la CI ; exercice complet à la main chaque
    trimestre.
52. **Suivi des erreurs.** Service compatible Sentry (Sentry ou GlitchTip), facultatif
    (`SENTRY_DSN`). Les téléphones envoient leurs erreurs à l'API (`POST /client-errors`, sans
    connexion, 20 par minute, 10 par ouverture de l'application), qui les transmet : un seul
    réglage, et rien ne part directement du téléphone vers un tiers. Aucune donnée saisie,
    aucune adresse IP, aucun nom.
53. **Alerte si l'API tombe.** Workflow GitHub planifié toutes les 10 minutes (e-mail), en
    attendant un service externe avec alerte par SMS une fois l'hébergeur choisi.
54. **Saisies refusées.** Écran « Saisies refusées » pour le patron et le conducteur de
    travaux, sur 7, 30 ou 90 jours, à partir des refus déjà enregistrés par la
    synchronisation (aucune nouvelle table).

## Choix de l'étape 5 (journal, photos, réserves, planning) — DÉCISION

55. **Deux journaux du même jour** (deux téléphones hors ligne) : rien n'est perdu. Les textes
    sont mis bout à bout (séparés par « — »), l'effectif garde le plus grand nombre, la météo
    est celle de la dernière saisie. Le chef de chantier relit et corrige le texte fusionné.
56. **Avancement d'un lot** : un relevé par lot et par jour, en pourcentage **cumulé**. Deux
    relevés du même jour gardent le plus grand. L'avancement attendu suppose un lot qui avance
    régulièrement entre ses dates prévues ; le lot est « en retard » si l'écart atteint le
    seuil d'alerte de l'entreprise (10 points par défaut, réglage déjà existant) ou si la fin
    prévue est passée. Les dates prévues se posent au bureau (patron, conducteur de travaux) ;
    le chef de chantier relève l'avancement. Aucun montant n'est affiché.
57. **Photos** : réduites sur le téléphone à 1600 px de côté, en JPEG (200 à 400 Ko). La fiche
    part avec la synchronisation, le fichier ensuite (`PUT /photos/:id/file`, 8 Mo au plus,
    JPEG seulement). Les 150 dernières photos venues d'autres téléphones restent en cache ;
    celles prises sur le téléphone y restent jusqu'à leur envoi. Les rattachements d'une photo
    (journal, réserve) suivent la ligne conservée après une fusion (hypothèse n° 22).
58. **Stockage des photos** : compatible S3 (stockage objet de l'hébergeur, ou Versity S3
    Gateway sur le même serveur : le projet MinIO ne publie plus d'image Docker), avec
    **versionnage** pour qu'une photo écrasée ou effacée se récupère. Sans
    stockage configuré, l'API refuse l'envoi des fichiers (`503`) et les photos attendent sur
    les téléphones ; la production exige le stockage.
59. **Journal en PDF** : journal, pointage du jour et 12 photos au plus (celles du journal et
    celles prises ce jour-là), cadres de signature du chef de chantier et du conducteur de
    travaux. Il ne contient que ce qui est arrivé au serveur.
60. **Réserves** : levée avec ou sans photo « après » ; l'heure de levée est posée par le
    serveur. Une réserve levée peut être rouverte.
61. **Notifications des échéances** : pas encore d'envoi par SMS, WhatsApp ou notification du
    téléphone (aucun fournisseur choisi). Les lots en retard, les réserves en retard et les
    échéances des 3 prochains jours s'affichent sur l'écran « Aujourd'hui ».
62. **Heure de Dakar = UTC** : le jour d'une photo est celui de son heure de prise de vue en
    UTC, qui est l'heure de Dakar.

## Choix de l'étape 6 (matériaux, livraisons, demandes) — DÉCISION

63. **Quantités seulement** : les prix déjà prévus dans la base (prix indicatif d'un matériau,
    prix unitaire d'une livraison) ne font pas partie de la synchronisation. Le téléphone ne
    peut ni les envoyer ni les recevoir, même pour le patron ; ils restent vides.
64. **Catalogue commun à l'entreprise** : matériaux et fournisseurs servent à tous les
    chantiers et sont visibles de tous les rôles. Le chef de chantier en ajoute sur place
    (une livraison ne doit pas attendre le bureau) ; il ne modifie que ceux qu'il a créés, le
    bureau (patron, conducteur de travaux) gère le reste. Le comptable consulte seulement.
65. **Unités** : sac, tonne, m³, m², mètre linéaire, kilo, barre, unité, litre et voyage
    (camion de sable ou de gravier). Quantités à 3 décimales au plus.
66. **Stock calculé** : le reste d'un matériau sur un chantier = livraisons − sorties +
    corrections de comptage. Un comptage enregistre l'écart avec le reste théorique (il ne
    remplace rien). Un stock négatif reste possible (saisies hors ligne sur deux téléphones)
    et s'affiche « à recompter ». Le seuil d'alerte d'un matériau, s'il est rempli, signale un
    stock bas sur « Aujourd'hui ».
67. **Demandes de matériaux** : le chef de chantier demande un ou plusieurs matériaux (sans
    doublon, 30 au plus), avec une date souhaitée et une précision. Il peut la modifier,
    l'annuler ou la supprimer tant que le bureau n'a pas répondu. Le bureau valide ou refuse,
    avec une réponse écrite facultative ; l'heure de la décision est posée par le serveur.
    Le bureau peut revenir sur sa décision. Suivi : demandée, validée, refusée, livrée,
    annulée.
68. **Livraison d'une demande** : une livraison reçue peut être rattachée à une demande du
    même chantier. Quand tout ce qui était demandé est arrivé, une demande validée passe
    d'elle-même à « livrée » ; le chef de chantier peut aussi la dire livrée (livraison
    enregistrée sans rattachement). Une demande encore « demandée » ne passe pas à « livrée »
    sans décision du bureau.
69. **Bon de livraison** : numéro et photo facultatifs ; la photo rejoint les photos du
    chantier (légende « Bon de livraison n° … ») et suit leurs règles (hypothèse n° 58).
70. **Commande au fournisseur** : hors de l'application. « Validée » veut dire que le bureau
    s'occupe de la commande ; l'application ne l'envoie pas au fournisseur.

## Choix de l'étape 7 (avancement par lot, page du client) — DÉCISION

71. **Avancement en quantités, au choix par lot** : le bureau donne à un lot une unité (m², m³,
    mètre linéaire, unité, kilo, tonne) et une quantité prévue. Le chef de chantier relève
    alors la quantité faite **cumulée** depuis le début du lot ; sans unité, le lot reste
    suivi en %. Quantités à 3 décimales au plus, aucun prix.
72. **Le % se calcule à la lecture** : pour un lot suivi en quantités, l'avancement d'un
    relevé = quantité faite ÷ quantité prévue (plafonné à 100 %). Si le bureau revoit la
    quantité prévue, l'avancement des anciens relevés change avec elle. Le téléphone envoie
    aussi le % pour les versions qui ne connaissent pas les quantités. L'alerte de retard
    (seuil n° 7) se lit sur ce %.
73. **Validation des relevés par le bureau** : patron ou conducteur de travaux, en ligne
    (écran Planning). Un relevé validé est verrouillé pour le chef de chantier ; le bureau
    peut encore le corriger, avec une trace dans le journal d'audit.
74. **« À vérifier » bloque la validation** (même règle que les pointages, n° 10) : deux
    relevés différents du même lot le même jour gardent le plus avancé, en % comme en
    quantité, et passent « à vérifier ». Le bureau confirme d'abord (« J'ai vérifié ce
    relevé »), puis valide.
75. **Le client ne voit que l'avancement validé** : page de lecture et PDF reprennent les
    relevés validés seulement. Le PDF du bureau dit combien de relevés attendent encore.
76. **Page du client par lien, sans compte** : le bureau crée un lien par personne
    (maître d'ouvrage, architecte…) et l'envoie lui-même (WhatsApp, courriel). Le serveur ne
    garde que l'empreinte (SHA-256) du jeton : le lien ne s'affiche qu'une fois ; perdu, on le
    retire et on en crée un autre. Un lien retiré, ou celui d'un chantier supprimé, ne montre
    plus rien. Le jeton est masqué dans les journaux de l'API. Pas de date d'expiration : à
    valider avec Metsan.
77. **Ce que voit le client** : nom de l'entreprise, chantier (nom, client, adresse, dates
    prévues), avancement global (moyenne pondérée par l'importance des lots), et par lot :
    % , quantité faite / prévue, dates prévues et un état « pas commencé / en cours /
    terminé ». **Pas** d'état « en retard » ni d'écart avec le planning : à confirmer avec
    Metsan. Jamais de montant, de nom d'ouvrier, de note du chef de chantier ni de réserve.
78. **Photos montrées au client** : seulement celles que le bureau choisit (« Montrer au
    client »), envoyées au serveur ; les 24 plus récentes sur la page, 8 dans le PDF. Le chef
    de chantier ne peut pas les choisir.
79. **Visites et débit** : la date de la dernière visite d'un lien est notée au plus une fois
    par heure ; les adresses publiques acceptent 60 appels par minute.

## Choix de l'étape 9 (connexion et mot de passe) — DÉCISION

Décision de Metsan, 17 décembre 2026 : le wolof et « un même numéro dans plusieurs
entreprises » sont retirés. Chaque employé se connecte avec son propre nom d'utilisateur, car
un numéro de téléphone est facile à deviner ; et le mot de passe doit suivre une règle.

80. **Nom d'utilisateur.** 3 à 32 caractères : lettres sans accent, chiffres, point, tiret ou
    souligné, avec au moins une lettre (un numéro de téléphone n'est donc pas accepté).
    Unique sur toute la plateforme, sans tenir compte des majuscules (gardé en minuscules).
    Le patron le choisit à la création du compte (« prénom.nom » proposé) et peut le changer
    dans Comptes. Le numéro de téléphone reste sur le compte, unique, comme contact.
81. **Comptes existants.** La migration donne à chacun « prénom.nom » sans accent ni espace ;
    si le nom est déjà pris, un chiffre est ajouté (`moussa.diop2`) ; un nom trop court devient
    `utilisateur`, et un compte effacé `efface-<id>`. Les téléphones déjà connectés le restent.
    Le patron voit le nom de chacun dans Comptes et le leur donne ; chacun le voit aussi dans
    « Plus ».
82. **Règle du mot de passe — DÉCISION (Metsan, 17 déc. 2026 : « ajouter juste majuscule »).**
    10 caractères au moins, au moins une lettre, au moins un chiffre et au moins une majuscule ;
    refusé s'il fait partie d'une liste d'une trentaine de mots de passe très courants
    (`azerty1234`, `senegal123`, `chantier1234`…, comparés sans tenir compte des majuscules) ou
    n'est qu'un caractère répété, ou s'il contient le nom d'utilisateur ou le numéro de
    téléphone. Pas de symbole obligatoire, pour rester facile à taper sur un téléphone de
    chantier. Un mot de passe choisi avant la majuscule est traité comme au n° 83. La même
    règle s'applique partout : création d'un compte, changement par le patron, mot de passe
    oublié, inscription, script de l'exploitant. Le téléphone dit précisément ce qui manque.
83. **Ancien mot de passe hors règle.** Le compte continue de marcher. À la prochaine connexion
    (en ligne), le serveur voit que le mot de passe tapé ne suit pas la règle et ouvre une
    session réduite : elle ne sert qu'à choisir un nouveau mot de passe (toute autre demande est
    refusée, `password_change_required`). Le téléphone affiche « Choisissez un nouveau mot de
    passe » avant d'entrer. Un téléphone déjà connecté garde sa session et continue de marcher
    hors ligne ; les saisies en attente restent sur le téléphone et partent après le
    changement. Abandonner ferme cette session réduite.
84. **Blocage du compte.** 5 mots de passe faux de suite, de n'importe quel téléphone ou adresse,
    bloquent le compte 15 minutes ; pendant ce temps même le bon mot de passe est refusé, avec
    le nombre de minutes restantes. Une connexion réussie remet le compteur à zéro. Un nom
    inconnu ne bloque rien. Le patron voit « Compte bloqué jusqu'à … » dans Comptes ; un
    nouveau mot de passe (donné par lui ou par « mot de passe oublié ») débloque tout de suite.
    Contrepartie acceptée : quelqu'un qui connaît un nom d'utilisateur peut bloquer ce compte
    15 minutes ; les téléphones déjà connectés ne sont pas touchés et continuent de travailler.
    Chaque blocage est tracé dans le journal d'audit (`user.locked`).
85. **Mot de passe oublié par nom d'utilisateur.** On donne son nom d'utilisateur ; le code part
    vers le numéro enregistré sur le compte. Un nouveau mot de passe refusé par la règle ne
    consomme pas le code. Un changement réussi débloque le compte.
86. **Création d'une entreprise.** Le script de l'exploitant demande `--utilisateur` pour le
    patron, et l'inscription (`POST /auth/register`) un nom d'utilisateur.

## Limites connues de la Phase 0

- 14 entités sont synchronisées (chantiers, lots, affectations d'utilisateurs et d'ouvriers,
  ouvriers, pointages, journaux, photos, réserves, relevés d'avancement, matériaux,
  fournisseurs, demandes de matériaux, mouvements de stock). Le schéma contient
  toutes les tables ; chaque étape branchera les siennes.
- Une modification refusée par le serveur reste affichée localement, signalée dans « Plus »,
  jusqu'à ce que l'utilisateur la renvoie ou l'annule (retour à la version serveur, étape 1).
- La validation des pointages se fait depuis « Aujourd'hui » → « Valider les pointages ». Un
  pointage « à vérifier » d'un jour passé se corrige dans l'écran de pointage (choix du jour).
- Le JavaScript initial pèse environ 261 Ko gzip pour un budget de 300 Ko. Les écrans de
  gestion (chantiers, ouvriers, comptes, paie, réglages) et ceux du chantier (journal, photos, réserves,
  planning, stock, page du client) sont chargés à la demande, et gardés sur le téléphone pour le hors ligne.
