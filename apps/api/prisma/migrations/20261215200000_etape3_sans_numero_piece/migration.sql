-- Étape 3 : l'application ne garde plus le numéro de pièce d'identité des ouvriers
-- (décision de Metsan, 14 décembre 2026). La colonne et toutes ses valeurs chiffrées sont
-- supprimées : il n'y a rien à récupérer.
ALTER TABLE "workers" DROP COLUMN "id_number_encrypted";
