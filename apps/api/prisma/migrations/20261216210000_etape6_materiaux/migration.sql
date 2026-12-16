-- Étape 6 : matériaux du chantier (stock, livraisons, demandes du chef de chantier au bureau).
-- Quantités seulement : aucune colonne de prix n'est ajoutée.

-- CreateEnum
CREATE TYPE "MaterialRequestStatus" AS ENUM ('demandee', 'validee', 'refusee', 'livree', 'annulee');

-- AlterEnum

ALTER TYPE "MaterialUnit" ADD VALUE 'kg';
ALTER TYPE "MaterialUnit" ADD VALUE 'ml';
ALTER TYPE "MaterialUnit" ADD VALUE 'voyage';

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "material_request_id" UUID;

-- CreateTable
CREATE TABLE "material_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "needed_by" DATE,
    "note" TEXT,
    "status" "MaterialRequestStatus" NOT NULL DEFAULT 'demandee',
    "office_note" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID,
    "server_seq" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "material_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "material_requests_company_id_server_seq_idx" ON "material_requests"("company_id", "server_seq");

-- CreateIndex
CREATE INDEX "material_requests_project_id_status_idx" ON "material_requests"("project_id", "status");

-- CreateIndex
CREATE INDEX "stock_movements_material_request_id_idx" ON "stock_movements"("material_request_id");

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_material_request_id_fkey" FOREIGN KEY ("material_request_id") REFERENCES "material_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

