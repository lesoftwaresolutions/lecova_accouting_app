import { createApp } from "./app";
import { logger } from "./lib/logger";
import { storageEncryptionEnabled } from "./lib/storage";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

if (process.env.NODE_ENV === "production") {
  for (const name of ["FIREBASE_PROJECT_ID", "STORAGE_ENCRYPTION_KEY", "CORS_ORIGINS"]) {
    if (!process.env[name]) throw new Error(`${name} must be set in production`);
  }
}
if (!storageEncryptionEnabled()) {
  logger.warn("STORAGE_ENCRYPTION_KEY is not set: uploaded documents are stored unencrypted (development only).");
}

const app = createApp();

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
