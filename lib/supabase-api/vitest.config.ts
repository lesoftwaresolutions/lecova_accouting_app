import { defineConfig } from "vitest/config";

/**
 * Reference tests against the LOCAL Supabase stack only (dummy users):
 *   test/adapter.reference.test.ts  the adapter vs the old API server's recorded answers
 *   test/lists.test.ts              fixed lists in the database vs the shared code
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
});
