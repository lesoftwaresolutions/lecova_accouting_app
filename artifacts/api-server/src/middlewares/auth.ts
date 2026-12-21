/**
 * Authentication and business-level authorisation.
 *
 * Identity: Firebase Authentication (unchanged for existing users). Clients send
 * the Firebase ID token as `Authorization: Bearer <token>`. The API verifies the
 * token signature against Google's public keys (free, no service account
 * needed), and checks issuer, audience (FIREBASE_PROJECT_ID) and expiry.
 *
 * Access: every accounting route runs `requireBusiness`, which loads the
 * business named in the `X-Business-Id` header (or the user's first business)
 * and checks the user is a member. Queries then filter by that business id.
 * The client is never trusted to choose a business it does not belong to.
 *
 * Invite-only beta (BETA_INVITE_ONLY, default on): a new account is only
 * provisioned if its VERIFIED email is in the beta_invites table.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import {
  betaInvitesTable,
  businessMembersTable,
  businessesTable,
  db,
  profilesTable,
  type Business,
  type Profile,
} from "@workspace/db";
import { HttpError } from "../lib/http";
import { logger } from "../lib/logger";

export interface VerifiedIdentity {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export type TokenVerifier = (token: string) => Promise<VerifiedIdentity>;

const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

type KeySet = Parameters<typeof jwtVerify>[1];

/** Firebase ID token verification against a key set (Google's in production). */
export function createFirebaseVerifier(getKeys: () => KeySet): TokenVerifier {
  return async (token) => {
    const projectId = process.env.FIREBASE_PROJECT_ID;
    if (!projectId) throw new HttpError(500, "auth_not_configured", "Sign-in is not configured on the server.");
    const { payload } = await jwtVerify(token, getKeys() as never, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub"],
    });
    return identityFromPayload(payload);
  };
}

let googleKeys: ReturnType<typeof createRemoteJWKSet> | null = null;
export const firebaseTokenVerifier: TokenVerifier = createFirebaseVerifier(() => {
  googleKeys ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
  return googleKeys;
});

export function identityFromPayload(payload: JWTPayload): VerifiedIdentity {
  if (typeof payload.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new HttpError(401, "invalid_token", "Your session is not valid. Please sign in again.");
  }
  const authTime = typeof payload.auth_time === "number" ? payload.auth_time : 0;
  if (authTime > Math.floor(Date.now() / 1000) + 300) {
    throw new HttpError(401, "invalid_token", "Your session is not valid. Please sign in again.");
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
    emailVerified: payload.email_verified === true,
  };
}

let verifier: TokenVerifier = firebaseTokenVerifier;
/** Tests replace the verifier with one backed by a local key pair. */
export function setTokenVerifier(next: TokenVerifier): void {
  verifier = next;
}

function devBypassEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.AUTH_DEV_BYPASS === "true";
}

export function assertAuthConfig(): void {
  if (process.env.NODE_ENV === "production" && process.env.AUTH_DEV_BYPASS === "true") {
    throw new Error("AUTH_DEV_BYPASS must never be enabled in production");
  }
  if (devBypassEnabled()) {
    logger.warn("AUTH_DEV_BYPASS is ON: requests may impersonate users with X-Dev-User-Email. Development only.");
  }
}

export interface RequestContext {
  identity: VerifiedIdentity;
  profile: Profile;
  business?: Business;
  role?: "owner" | "editor" | "viewer";
  isAdmin: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ctx?: RequestContext;
    }
  }
}

async function identify(req: Request): Promise<VerifiedIdentity> {
  if (devBypassEnabled()) {
    const devEmail = req.header("x-dev-user-email");
    if (devEmail) {
      return { uid: `dev:${devEmail.toLowerCase()}`, email: devEmail.toLowerCase(), emailVerified: true };
    }
  }
  const header = req.header("authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+)$/.exec(header);
  if (!match) throw new HttpError(401, "unauthenticated", "Please sign in to continue.");
  try {
    return await verifier(match[1]);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, "invalid_token", "Your session has expired. Please sign in again.");
  }
}

function inviteOnly(): boolean {
  return process.env.BETA_INVITE_ONLY !== "false";
}

function adminEmails(): Set<string> {
  return new Set(
    (process.env.BETA_ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

async function checkInvite(identity: VerifiedIdentity): Promise<void> {
  if (!inviteOnly()) return;
  if (identity.email && adminEmails().has(identity.email) && identity.emailVerified) return;
  if (!identity.email) {
    throw new HttpError(403, "not_invited", "LECOVA is in an invite-only beta. This account has no email address.");
  }
  if (process.env.REQUIRE_EMAIL_VERIFIED !== "false" && !identity.emailVerified) {
    throw new HttpError(
      403,
      "email_not_verified",
      "Please verify your email address using the link we sent you, then sign in again.",
    );
  }
  const [invite] = await db
    .select()
    .from(betaInvitesTable)
    .where(eq(betaInvitesTable.email, identity.email))
    .limit(1);
  if (!invite || invite.revoked) {
    throw new HttpError(
      403,
      "not_invited",
      "LECOVA is in an invite-only beta and this email has not been invited yet.",
    );
  }
  if (!invite.acceptedAt) {
    await db.update(betaInvitesTable).set({ acceptedAt: new Date() }).where(eq(betaInvitesTable.id, invite.id));
  }
}

/** Verifies the user, provisioning a profile on first sign-in (if invited). */
export const requireUser: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  const identity = await identify(req);
  const [existing] = await db
    .select()
    .from(profilesTable)
    .where(eq(profilesTable.firebaseUid, identity.uid))
    .limit(1);
  // Existing users are re-checked too, so revoking an invite removes access.
  await checkInvite(identity);
  let profile = existing;
  if (!profile) {
    [profile] = await db
      .insert(profilesTable)
      .values({
        firebaseUid: identity.uid,
        email: identity.email,
        fullName: identity.email?.split("@")[0] ?? "LECOVA user",
        lastSeenAt: new Date(),
      })
      .onConflictDoNothing({ target: profilesTable.firebaseUid })
      .returning();
    profile ??= (
      await db.select().from(profilesTable).where(eq(profilesTable.firebaseUid, identity.uid)).limit(1)
    )[0];
  } else if (!profile.lastSeenAt || Date.now() - profile.lastSeenAt.getTime() > 15 * 60_000) {
    await db.update(profilesTable).set({ lastSeenAt: new Date(), email: identity.email }).where(eq(profilesTable.id, profile.id));
  }
  req.ctx = {
    identity,
    profile,
    isAdmin: Boolean(identity.email && identity.emailVerified && adminEmails().has(identity.email)),
  };
  next();
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.ctx?.isAdmin) throw new HttpError(403, "forbidden", "Only LECOVA beta administrators can do that.");
  next();
};

export async function membershipsFor(profileId: string) {
  return db
    .select({ business: businessesTable, role: businessMembersTable.role })
    .from(businessMembersTable)
    .innerJoin(businessesTable, eq(businessMembersTable.businessId, businessesTable.id))
    .where(eq(businessMembersTable.profileId, profileId))
    .orderBy(asc(businessesTable.createdAt));
}

/**
 * Loads the active business and checks membership. `write` requires the
 * owner or editor role; viewers are read-only.
 */
export function requireBusiness(access: "read" | "write" = "read"): RequestHandler {
  return async (req, _res, next) => {
    const ctx = req.ctx;
    if (!ctx) throw new HttpError(401, "unauthenticated", "Please sign in to continue.");
    const requested = req.header("x-business-id");
    if (requested && !/^[0-9a-f-]{36}$/i.test(requested)) {
      throw new HttpError(400, "bad_business", "Invalid business id.");
    }
    const conditions = [eq(businessMembersTable.profileId, ctx.profile.id)];
    if (requested) conditions.push(eq(businessMembersTable.businessId, requested));
    const [membership] = await db
      .select({ business: businessesTable, role: businessMembersTable.role })
      .from(businessMembersTable)
      .innerJoin(businessesTable, eq(businessMembersTable.businessId, businessesTable.id))
      .where(and(...conditions))
      .orderBy(asc(businessesTable.createdAt))
      .limit(1);
    if (!membership) {
      if (requested) throw new HttpError(404, "not_found", "Business not found");
      throw new HttpError(409, "needs_onboarding", "Set up your business details to start.");
    }
    const role = membership.role as RequestContext["role"];
    if (access === "write" && role === "viewer") {
      throw new HttpError(403, "forbidden", "You have view-only access to this business.");
    }
    ctx.business = membership.business;
    ctx.role = role;
    next();
  };
}

/** Narrow helper for route handlers. */
export function ctxOf(req: Request): Required<Pick<RequestContext, "business" | "profile" | "identity">> & RequestContext {
  if (!req.ctx?.business) throw new HttpError(500, "no_context", "Business context missing");
  return req.ctx as Required<Pick<RequestContext, "business" | "profile" | "identity">> & RequestContext;
}

