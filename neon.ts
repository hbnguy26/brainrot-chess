import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: false,
  functions: {
    // The game API (Hono). Slug is permanent: it is part of the URL.
    api: {
      name: "Brainrot Chess API",
      source: "apps/server/src/function.ts",
      // PGlite (embedded Postgres for local dev/tests) is imported lazily but never runs here.
      externalPackages: [{ name: "@electric-sql/pglite", includeFiles: false }],
    },
  },
  triggers: {
    // 05:15 UTC = 00:15 in New York in winter, 01:15 in summer. Runs after the day rolls over.
    // The API also creates missing challenges on demand, so a missed run is harmless.
    "daily-job": {
      type: "schedule",
      function: "api",
      cron: "15 5 * * *",
      functionPath: "/cron",
      enabled: true,
    },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
