# Hypothèses et points à valider

Les « Phases » citées ici renvoient à l'ancien découpage. Le nouvel ordre de travail, et la
correspondance phase → étape, est dans [ROADMAP.md](ROADMAP.md).

Chaque hypothèse faite faute d'information est notée ici. Statuts : **À VALIDER** (attend une
décision métier ou juridique), **DÉCISION** (choix technique assumé, révisable).

## Règles métier, légales et fiscales — À VALIDER

Aucune de ces valeurs n'est codée en dur : ce sont des paramètres de l'entreprise
(`companies`, `packages/shared/src/settings.ts`).

| #   | Paramètre                             | Valeur par défaut | À valider avec                                              |
| --- | ------------------------------------- | ----------------- | ----------------------------------------------------------- |
| 1   | TVA                                   | 18 %              | Comptable (exonérations éventuelles selon le marché)        |
| 2   | Retenue de garantie                   | 5 %               | Contrats types de l'entreprise (5 % et 10 % se rencontrent) |
| 3   | Avance de démarrage                   | 0 %               | Contrats                                                    |
| 4   | Majoration des heures supplémentaires | +15 % (× 1,15)    | Convention collective du BTP / inspection du travail        |
| 5   | Heures par journée de travail         | 8 h               | Usage de l'entreprise                                       |
| 6   | Période de paie                       | 7 jours           | Usage de l'entreprise (semaine ou quinzaine)                |
| 7   | Seuil d'alerte budget / avancement    | 10 points         | Gérant                                                      |

8. **Données personnelles.** Le schéma prévoit le chiffrement du numéro de pièce et la
   suppression logique, mais ni le recueil du consentement ni les procédures d'accès et de
   suppression ne sont implémentés (Phase 6). La conformité à la loi sénégalaise sur les données
   personnelles est à vérifier avec un juriste ou la CDP avant toute mise en production.
9. **Statut « retard ».** Compté comme une présence dans le résumé du pointage. Son effet sur la
   paie reste à définir en Phase 1.
10. **Fusion de deux pointages contradictoires.** Le statut retenu est celui de la dernière
    saisie arrivée ; les heures sup prennent le maximum ; la ligne est marquée « à vérifier ».
    À confirmer : faut-il plutôt bloquer la paie tant qu'un responsable n'a pas tranché ?

## Choix techniques — DÉCISION

11. **Versions.** Node 22 LTS (Node 20 est en fin de vie), Prisma 7 avec adaptateur `pg`,
    TypeScript 5.9, Vite 7, Vitest 3, React 18, Tailwind 4, zod 4. TypeScript 7 et Vite 8,
    très récents, seront évalués plus tard.
12. **« Dernière écriture » = dernière arrivée au serveur**, pas l'horloge du téléphone.
    `clientTimestamp` et `baseSeq` sont conservés dans `sync_mutations` pour le diagnostic.
13. **Périmètre de synchronisation.** Chaque appareil reçoit toutes les données de son
    entreprise (montants masqués selon le rôle). Le filtrage par chantier affecté viendra en
    Phase 1 : il demande une resynchronisation quand les affectations changent.
14. **Rôle client (viewer).** Il ne se connecte pas à l'application : il consultera des liens de
    lecture (Phase 6).
15. **Pas de rotation du jeton de rafraîchissement.** Sur un réseau instable, une réponse perdue
    pendant la rotation déconnecterait l'utilisateur à tort. En contrepartie : expiration
    glissante, jeton lié à l'appareil, révocation immédiate.
16. **Jetons dans `localStorage`.** Simple et compatible avec une API sur un autre domaine, mais
    exposé en cas de faille XSS. À revoir en Phase 6 (cookie `httpOnly`, politique CSP stricte).
17. **`created_at` = heure d'arrivée au serveur.** L'heure de saisie sur le téléphone est dans
    `sync_mutations.client_timestamp`.
18. **Montants en `BIGINT`**, convertis en nombres JavaScript (exacts jusqu'à 9 × 10¹⁵ FCFA).
19. **Espaces insécables** dans les montants (« 1 250 000 FCFA ») pour éviter les coupures de ligne.
20. **Téléphone = identifiant unique sur toute la plateforme.** Une personne ne peut pas avoir
    un compte dans deux entreprises avec le même numéro.
21. **Table `project_workers`** ajoutée au modèle demandé : nécessaire pour savoir quels ouvriers
    afficher sur le pointage d'un chantier.
22. **Références vers les photos sans clé étrangère** : l'enregistrement métier ne doit pas
    dépendre de l'arrivée de la photo.
23. **Inscription ouverte** (`POST /auth/register`) activable par `ALLOW_REGISTRATION` ; à
    désactiver en production tant qu'il n'y a pas de parcours d'inscription contrôlé.
24. **Migration initiale.** Générée par le moteur de schéma officiel de Prisma (variante
    WebAssembly), car le binaire n'était pas téléchargeable depuis l'environnement de
    développement. Son contenu est identique à celui de `prisma migrate dev`.

## Limites connues de la Phase 0

- Seules 6 entités sont synchronisées (chantiers, lots, affectations d'utilisateurs et
  d'ouvriers, ouvriers, pointages). Le schéma contient toutes les tables ; chaque phase
  branchera les siennes.
- L'écran de pointage est une version de base (présent / absent, « Tous présents »).
- Une modification refusée par le serveur reste affichée localement, signalée dans « Plus ».
  L'annulation (retour à la version serveur) viendra en Phase 1.
- Les chantiers, ouvriers et comptes se créent par l'API ou les données de démo : leurs écrans
  arrivent en Phase 1.
- Les données de démo ne couvrent pas encore livraisons et situations (Phases 3 et 4).
- Le JavaScript initial pèse environ 230 Ko gzip pour un budget de 300 Ko. Les modules des
  phases suivantes devront être chargés à la demande.
