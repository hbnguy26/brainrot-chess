import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// `neon env pull` / `neon deploy` write .env.local; a hand-written .env also works.
// dotenv never overrides a value that is already set, so .env.local wins over .env.
config({ path: ['../../.env.local', '../../.env'], quiet: true });

// Migrations need the DIRECT (non-pooled) Neon URL; the app uses the pooled one.
// DATABASE_URL_UNPOOLED is Neon's name for it; DATABASE_URL_DIRECT is kept for older .env files.
const url =
  process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL ?? '';

// Same strict TLS as the app (see strictSsl in src/index.ts).
const strictUrl = url.replace(/([?&]sslmode=)(prefer|require|verify-ca)\b/, '$1verify-full');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
  dbCredentials: { url: strictUrl },
  strict: true,
  verbose: true,
});
