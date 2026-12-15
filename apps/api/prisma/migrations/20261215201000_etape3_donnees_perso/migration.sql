-- Étape 3 : information des personnes et effacement à la demande (loi 2008-12).
ALTER TABLE "users" ADD COLUMN "privacy_notice_version" TEXT,
ADD COLUMN "privacy_accepted_at" TIMESTAMPTZ(3),
ADD COLUMN "anonymized_at" TIMESTAMPTZ(3);

ALTER TABLE "workers" ADD COLUMN "informed_at" DATE,
ADD COLUMN "anonymized_at" TIMESTAMPTZ(3);
