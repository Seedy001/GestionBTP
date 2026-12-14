// Valeurs par défaut pour les tests : ils tournent sans fichier .env, pourvu qu'un PostgreSQL
// soit joignable (docker compose up -d postgres, puis pnpm db:test:prepare).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://chantier:chantier@localhost:5432/chantierfacile';
process.env.TEST_DATABASE_URL ??=
  'postgresql://chantier:chantier@localhost:5432/chantierfacile_test';
process.env.JWT_SECRET ??= 'secret-de-test-uniquement-0123456789-abcdef';
process.env.FIELD_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.ALLOW_REGISTRATION = 'true';
