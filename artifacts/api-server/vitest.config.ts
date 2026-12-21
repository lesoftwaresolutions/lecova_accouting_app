import { defineConfig } from "vitest/config";

const testDb = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@localhost:55432/lecova_test";
if (!/test/i.test(testDb)) {
  throw new Error("Refusing to run tests: TEST_DATABASE_URL must point at a database whose name contains 'test'.");
}

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      FIREBASE_PROJECT_ID: "lecova-test",
      DATABASE_URL: testDb,
      BETA_INVITE_ONLY: "true",
      BETA_ADMIN_EMAILS: "admin@lecova.test",
      STORAGE_DIR: "/var/tmp/lecova-test-uploads",
      STORAGE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      OCR_CACHE_DIR: "/var/tmp/lecova-test-ocr",
      RATE_LIMIT_PER_MINUTE: "100000",
      UPLOADS_PER_10_MIN: "100000",
    },
  },
});
