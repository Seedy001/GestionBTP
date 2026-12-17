-- Étape 7 : avancement par lot en quantités, validation des relevés, page de lecture du client.
-- Aucun montant : l'unité et les quantités seulement. Les lignes existantes ne changent pas
-- (lots sans quantité prévue = avancement en %, relevés non validés, photos non montrées).

-- CreateEnum
CREATE TYPE "LotUnit" AS ENUM ('m2', 'm3', 'ml', 'unite', 'kg', 'tonne');

-- AlterTable
ALTER TABLE "lots" ADD COLUMN     "planned_quantity" DECIMAL(14,3),
ADD COLUMN     "unit" "LotUnit";

-- AlterTable
ALTER TABLE "photos" ADD COLUMN     "client_visible" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "progress_entries" ADD COLUMN     "needs_review" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "quantity" DECIMAL(14,3),
ADD COLUMN     "validated_at" TIMESTAMPTZ(3),
ADD COLUMN     "validated_by" UUID;

-- CreateTable
CREATE TABLE "client_links" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "last_viewed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "client_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_links_token_hash_key" ON "client_links"("token_hash");

-- CreateIndex
CREATE INDEX "client_links_company_id_project_id_idx" ON "client_links"("company_id", "project_id");

-- AddForeignKey
ALTER TABLE "client_links" ADD CONSTRAINT "client_links_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_links" ADD CONSTRAINT "client_links_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

