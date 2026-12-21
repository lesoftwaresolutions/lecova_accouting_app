import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pinoHttp from "pino-http";
import router from "./routes";
import { errorHandler } from "./lib/http";
import { logger } from "./lib/logger";
import { assertAuthConfig } from "./middlewares/auth";

export function createApp(): Express {
  assertAuthConfig();
  const app: Express = express();
  const isProduction = process.env.NODE_ENV === "production";

  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  app.disable("x-powered-by");

  app.use(
    pinoHttp({
      logger,
      serializers: {
        req(req) {
          return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
        },
        res(res) {
          return { statusCode: res.statusCode };
        },
      },
    }),
  );
  app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));

  // CORS: an explicit allowlist in production. Native mobile requests have no
  // Origin header and are unaffected. Auth uses bearer tokens, not cookies.
  const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  app.use(
    cors({
      origin: origins.length ? origins : !isProduction,
      credentials: false,
      allowedHeaders: ["Authorization", "Content-Type", "X-Business-Id", "X-Dev-User-Email"],
      exposedHeaders: ["Content-Disposition"],
    }),
  );

  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300),
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "rate_limited", message: "Too many requests. Please wait a moment and try again." },
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));

  app.use("/api", router);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found", message: "Not found" });
  });
  app.use(errorHandler);
  return app;
}

export default createApp;
