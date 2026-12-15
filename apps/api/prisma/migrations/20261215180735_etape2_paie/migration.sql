/*
  Warnings:

  - You are about to drop the column `overtime_multiplier` on the `companies` table. All the data in the column will be lost.
  - You are about to drop the column `overtime_multiplier` on the `pay_periods` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "attendances" ADD COLUMN     "night_hours" DECIMAL(4,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "companies" DROP COLUMN "overtime_multiplier",
ADD COLUMN     "logo_data_url" TEXT,
ADD COLUMN     "payroll_rules" JSONB,
ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "pay_lines" ADD COLUMN     "details" JSONB;

-- AlterTable
ALTER TABLE "pay_periods" DROP COLUMN "overtime_multiplier",
ADD COLUMN     "holidays" JSONB,
ADD COLUMN     "rules" JSONB;

-- CreateTable
CREATE TABLE "public_holidays" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "public_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_resets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "public_holidays_company_id_date_key" ON "public_holidays"("company_id", "date");

-- CreateIndex
CREATE INDEX "password_resets_user_id_created_at_idx" ON "password_resets"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "public_holidays" ADD CONSTRAINT "public_holidays_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
