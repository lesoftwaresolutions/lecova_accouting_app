import { defineConfig } from "vitest/config";
import base from "./vitest.config";

/** Stage 7 parity run (API server vs the Supabase adapter): see test-parity/adapter.parity.test.ts. */
export default defineConfig({
  test: {
    ...base.test,
    include: ["test-parity/**/*.parity.test.ts"],
    testTimeout: 120_000,
  },
});
