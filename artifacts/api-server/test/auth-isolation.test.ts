import { describe, expect, it } from "vitest";
import request from "supertest";
import { generateKeyPair } from "jose";
import { eq } from "drizzle-orm";
import { betaInvitesTable, businessMembersTable, db, profilesTable } from "@workspace/db";
import { app, invite, newUser, tokenFor } from "./helpers";

describe("authentication", () => {
  it("health check is public", async () => {
    const res = await request(app).get("/api/healthz");
    expect(res.status).toBe(200);
  });

  it("rejects requests with no token or a malformed token", async () => {
    expect((await request(app).get("/api/me")).status).toBe(401);
    expect((await request(app).get("/api/dashboard")).status).toBe(401);
    expect((await request(app).get("/api/me").set("Authorization", "Bearer not-a-jwt")).status).toBe(401);
  });

  it("rejects tokens for another Firebase project, the wrong issuer, expired tokens and forged signatures", async () => {
    await invite("audience@lecova.test");
    const wrongAud = await tokenFor("audience@lecova.test", { audience: "someone-elses-project" });
    const wrongIss = await tokenFor("audience@lecova.test", { issuer: "https://evil.example.com" });
    const expired = await tokenFor("audience@lecova.test", { expiresIn: "-10s" });
    const { privateKey } = await generateKeyPair("RS256");
    const forged = await tokenFor("audience@lecova.test", { key: privateKey as CryptoKey });
    for (const t of [wrongAud, wrongIss, expired, forged]) {
      const res = await request(app).get("/api/me").set("Authorization", `Bearer ${t}`);
      expect(res.status).toBe(401);
    }
  });

  it("enforces the invite-only beta server-side", async () => {
    const token = await tokenFor("stranger@lecova.test");
    const res = await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("not_invited");
    const profiles = await db.select().from(profilesTable).where(eq(profilesTable.email, "stranger@lecova.test"));
    expect(profiles).toHaveLength(0);
  });

  it("requires a verified email before honouring an invite", async () => {
    await invite("unverified@lecova.test");
    const token = await tokenFor("unverified@lecova.test", { verified: false });
    const res = await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("email_not_verified");
  });

  it("provisions an invited user once and revoking the invite removes access", async () => {
    await invite("invited@lecova.test");
    const token = await tokenFor("invited@lecova.test");
    const first = await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    expect(first.status).toBe(200);
    expect(first.body.businesses).toEqual([]);
    await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    const profiles = await db.select().from(profilesTable).where(eq(profilesTable.email, "invited@lecova.test"));
    expect(profiles).toHaveLength(1);
    const noBusiness = await request(app).get("/api/dashboard/summary").set("Authorization", `Bearer ${token}`);
    expect(noBusiness.status).toBe(409);
    expect(noBusiness.body.error).toBe("needs_onboarding");
    await db.update(betaInvitesTable).set({ revoked: true }).where(eq(betaInvitesTable.email, "invited@lecova.test"));
    expect((await request(app).get("/api/me").set("Authorization", `Bearer ${token}`)).status).toBe(403);
  });

  it("only beta administrators can manage invites", async () => {
    const user = await newUser();
    expect((await user.post("/api/admin/invites").send({ email: "x@lecova.test" })).status).toBe(403);
    const adminToken = await tokenFor("admin@lecova.test");
    const res = await request(app).post("/api/admin/invites").set("Authorization", `Bearer ${adminToken}`).send({ email: "New.Person@Lecova.test" });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe("new.person@lecova.test");
  });

  it("the development bypass header does nothing outside development", async () => {
    const res = await request(app).get("/api/me").set("X-Dev-User-Email", "admin@lecova.test");
    expect(res.status).toBe(401);
  });
});

describe("business data isolation", () => {
  it("one user can never read, change or link another user's records", async () => {
    const alice = await newUser();
    const bob = await newUser();

    const vehicle = await alice.post("/api/vehicles").send({ name: "Alice car", type: "car" });
    expect(vehicle.status).toBe(201);
    const txn = await alice.post("/api/transactions").send({ kind: "expense", date: "2025-06-01", description: "Alice fuel", category: "Vehicle fuel and charging", amount: 50 });
    expect(txn.status).toBe(201);
    const inv = await alice.post("/api/invoices").send({ customerName: "Client", issueDate: "2025-06-01", dueDate: "2025-06-30", lineItems: [{ description: "Work", quantity: 1, unitPrice: 100 }] });
    expect(inv.status).toBe(201);

    // Bob's lists are empty
    expect((await bob.get("/api/transactions")).body).toEqual([]);
    expect((await bob.get("/api/invoices")).body).toEqual([]);
    expect((await bob.get("/api/vehicles")).body).toEqual([]);
    // Direct access by id is 404 (not 403, so ids are not confirmed to exist)
    expect((await bob.get(`/api/transactions/${txn.body.id}`)).status).toBe(404);
    expect((await bob.patch(`/api/transactions/${txn.body.id}`).send({ amount: 1 })).status).toBe(404);
    expect((await bob.del(`/api/transactions/${txn.body.id}`)).status).toBe(404);
    expect((await bob.get(`/api/invoices/${inv.body.id}`)).status).toBe(404);
    expect((await bob.post(`/api/invoices/${inv.body.id}/duplicate`)).status).toBe(404);
    expect((await bob.get(`/api/invoices/${inv.body.id}/pdf`)).status).toBe(404);
    // Bob cannot link Alice's vehicle to his own record
    const link = await bob.post("/api/transactions").send({ kind: "expense", date: "2025-06-01", description: "x", category: "Travel", amount: 5, vehicleId: vehicle.body.id });
    expect(link.status).toBe(400);
    // Bob cannot switch into Alice's business with the header
    const hijack = await request(app).get("/api/transactions").set("Authorization", `Bearer ${bob.token}`).set("X-Business-Id", alice.businessId);
    expect(hijack.status).toBe(404);
    // Alice's record is unchanged
    const check = await alice.get(`/api/transactions/${txn.body.id}`);
    expect(check.body.amount).toBe(50);
  });

  it("viewers are read-only", async () => {
    const owner = await newUser();
    const viewer = await newUser();
    const [viewerProfile] = await db.select().from(profilesTable).where(eq(profilesTable.email, viewer.email));
    await db.insert(businessMembersTable).values({ businessId: owner.businessId, profileId: viewerProfile.id, role: "viewer" });
    const asViewer = (method: "get" | "post") =>
      request(app)[method]("/api/transactions").set("Authorization", `Bearer ${viewer.token}`).set("X-Business-Id", owner.businessId);
    expect((await asViewer("get")).status).toBe(200);
    const write = await asViewer("post").send({ kind: "income", date: "2025-06-01", description: "x", category: "Sales", amount: 5 });
    expect(write.status).toBe(403);
  });
});
