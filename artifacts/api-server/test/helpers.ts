import { randomUUID } from "node:crypto";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from "jose";
import request from "supertest";
import { betaInvitesTable, db } from "@workspace/db";
import { createApp } from "../src/app";
import { createFirebaseVerifier, setTokenVerifier } from "../src/middlewares/auth";

const PROJECT = "lecova-test";
let keys: { privateKey: CryptoKey; jwk: JWK } | null = null;

export async function setupAuth() {
  if (keys) return;
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  keys = { privateKey: privateKey as CryptoKey, jwk };
  const set = createLocalJWKSet({ keys: [jwk] });
  setTokenVerifier(createFirebaseVerifier(() => set));
}

export async function tokenFor(
  email: string,
  opts: { uid?: string; verified?: boolean; audience?: string; issuer?: string; expiresIn?: string; key?: CryptoKey } = {},
) {
  await setupAuth();
  return new SignJWT({ email, email_verified: opts.verified ?? true, auth_time: Math.floor(Date.now() / 1000) - 10 })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setSubject(opts.uid ?? `uid-${email}`)
    .setIssuer(opts.issuer ?? `https://securetoken.google.com/${PROJECT}`)
    .setAudience(opts.audience ?? PROJECT)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? "1h")
    .sign(opts.key ?? keys!.privateKey);
}

export async function invite(email: string) {
  await db.insert(betaInvitesTable).values({ email }).onConflictDoUpdate({ target: betaInvitesTable.email, set: { revoked: false } });
}

export const app = createApp();

export interface TestUser {
  email: string;
  token: string;
  businessId: string;
  get: (url: string) => request.Test;
  post: (url: string) => request.Test;
  patch: (url: string) => request.Test;
  del: (url: string) => request.Test;
}

/** Invited, verified user with their own business. */
export async function newUser(type: "sole_trader" | "limited_company" = "sole_trader", extra: Record<string, unknown> = {}): Promise<TestUser> {
  const email = `user-${randomUUID().slice(0, 8)}@lecova.test`;
  await invite(email);
  const token = await tokenFor(email);
  const res = await request(app)
    .post("/api/businesses")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: `Test ${type}`, type, ...extra });
  if (res.status !== 201) throw new Error(`business create failed ${res.status} ${JSON.stringify(res.body)}`);
  const businessId = res.body.id as string;
  const wrap = (method: "get" | "post" | "patch" | "delete") => (url: string) =>
    request(app)[method](url).set("Authorization", `Bearer ${token}`).set("X-Business-Id", businessId);
  return { email, token, businessId, get: wrap("get"), post: wrap("post"), patch: wrap("patch"), del: wrap("delete") };
}

export function todayISO() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}
