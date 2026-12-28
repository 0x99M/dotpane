import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` writes SQL migrations from src/schema.ts. Migrations are forward-only and
// immutable once released (TC-DB-006).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  strict: true,
  verbose: true,
});
