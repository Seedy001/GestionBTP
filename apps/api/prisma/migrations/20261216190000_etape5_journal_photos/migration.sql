-- Étape 5 : journal du jour, photos, réserves et planning par lot.

-- Photos : la référence au journal devient souple (hypothèse n° 22). Une photo prise hors ligne
-- ne doit pas dépendre de l'arrivée du journal, ni d'un journal fusionné avec celui d'un collègue.
ALTER TABLE "photos" DROP CONSTRAINT "photos_daily_report_id_fkey";

-- Planning simple : dates prévues de chaque lot.
ALTER TABLE "lots" ADD COLUMN "planned_start" DATE,
ADD COLUMN "planned_end" DATE;

-- Relevés d'avancement : chantier recopié (périmètre du chef de chantier, synchronisation),
-- renseigné depuis le lot pour les lignes existantes.
ALTER TABLE "progress_entries" ADD COLUMN "project_id" UUID;
UPDATE "progress_entries" AS p SET "project_id" = l."project_id" FROM "lots" AS l WHERE l."id" = p."lot_id";
ALTER TABLE "progress_entries" ALTER COLUMN "project_id" SET NOT NULL;

-- Un relevé par lot et par jour : on garde le plus récent si des doublons existent déjà.
DELETE FROM "progress_entries" AS a USING "progress_entries" AS b
WHERE a."lot_id" = b."lot_id" AND a."date" = b."date" AND a."server_seq" < b."server_seq";
DROP INDEX "progress_entries_lot_id_date_idx";
CREATE UNIQUE INDEX "progress_entries_lot_id_date_key" ON "progress_entries"("lot_id", "date");
CREATE INDEX "progress_entries_project_id_idx" ON "progress_entries"("project_id");

ALTER TABLE "progress_entries" ADD CONSTRAINT "progress_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
