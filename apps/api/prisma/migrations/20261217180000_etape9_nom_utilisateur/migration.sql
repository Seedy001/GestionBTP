-- Étape 9 : connexion par nom d'utilisateur (le numéro de téléphone, facile à deviner, devient un
-- simple contact), blocage d'un compte après des mots de passe faux, et session limitée au
-- changement de mot de passe quand celui saisi ne suit pas la nouvelle règle.
--
-- Comptes existants : un nom d'utilisateur est tiré du nom de la personne (« Moussa Diop » →
-- « moussa.diop »), avec un chiffre ajouté s'il est déjà pris. Le patron le voit et peut le
-- changer dans l'écran Comptes. Les sessions ouvertes ne sont pas touchées.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "failed_logins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "locked_until" TIMESTAMPTZ(3),
ADD COLUMN     "username" TEXT;

DO $$
DECLARE
  u RECORD;
  base TEXT;
  candidate TEXT;
  n INTEGER;
BEGIN
  FOR u IN SELECT id, name, anonymized_at FROM "users" ORDER BY created_at, id LOOP
    IF u.anonymized_at IS NOT NULL THEN
      candidate := 'efface-' || u.id::text;
    ELSE
      base := lower(translate(
        u.name,
        'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝŸ',
        'aaaaaaceeeeiiiinooooouuuuyyaaaaaaceeeeiiiinooooouuuuyy'
      ));
      base := regexp_replace(base, '[^a-z0-9]+', '.', 'g');
      base := regexp_replace(base, '^\.+|\.+$', '', 'g');
      base := regexp_replace(left(base, 29), '\.+$', '', 'g');
      IF length(base) < 3 OR base !~ '[a-z]' THEN
        base := 'utilisateur';
      END IF;
      candidate := base;
      n := 1;
      WHILE EXISTS (SELECT 1 FROM "users" WHERE username = candidate) LOOP
        n := n + 1;
        candidate := base || n::text;
      END LOOP;
    END IF;
    UPDATE "users" SET username = candidate WHERE id = u.id;
  END LOOP;
END $$;

ALTER TABLE "users" ALTER COLUMN "username" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN     "password_change_required" BOOLEAN NOT NULL DEFAULT false;
