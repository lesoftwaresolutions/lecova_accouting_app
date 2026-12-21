import { Router, type IRouter } from "express";
import { and, asc, desc, eq } from "drizzle-orm";
import { BusinessInput, BusinessUpdate, ContactInput, ContactUpdate, InviteInput } from "@workspace/contracts";
import { betaInvitesTable, businessMembersTable, businessesTable, clientsTable, db } from "@workspace/db";
import { audit } from "../lib/audit";
import { businessDto, contactDto } from "../lib/dto";
import { HttpError, notFound, paramId, parse, queryString } from "../lib/http";
import { ctxOf, membershipsFor, requireAdmin, requireBusiness } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/me", async (req, res) => {
  const ctx = req.ctx!;
  const memberships = await membershipsFor(ctx.profile.id);
  res.json({
    profile: { id: ctx.profile.id, email: ctx.profile.email, fullName: ctx.profile.fullName },
    businesses: memberships.map((m) => businessDto(m.business, m.role)),
    isAdmin: ctx.isAdmin,
  });
});

router.post("/businesses", async (req, res) => {
  const ctx = req.ctx!;
  const input = parse(BusinessInput, req.body);
  const existing = await membershipsFor(ctx.profile.id);
  if (existing.length >= 5) throw new HttpError(400, "limit", "The beta supports up to five businesses per account.");
  const isCompany = input.type === "limited_company";
  const business = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(businessesTable)
      .values({
        ownerId: ctx.profile.id,
        name: input.name,
        type: input.type,
        activities: input.activities,
        vatRegistered: input.vatRegistered,
        vatNumber: input.vatNumber ?? null,
        taxRegion: input.taxRegion,
        financialYearStartMonth: input.financialYearStartMonth ?? 4,
        financialYearStartDay: input.financialYearStartDay ?? (isCompany ? 1 : 6),
        invoicePrefix: input.invoicePrefix ?? "INV",
        defaultPaymentTermsDays: input.defaultPaymentTermsDays ?? 30,
        address: input.address ?? null,
        companyNumber: input.companyNumber ?? null,
      })
      .returning();
    await tx.insert(businessMembersTable).values({ businessId: created.id, profileId: ctx.profile.id, role: "owner" });
    return created;
  });
  ctx.business = business;
  await audit(req, "business.create", "business", business.id, { type: business.type });
  res.status(201).json(businessDto(business, "owner"));
});

router.patch("/businesses/current", requireBusiness("write"), async (req, res) => {
  const { business, role } = ctxOf(req);
  if (role !== "owner") throw new HttpError(403, "forbidden", "Only the business owner can change these settings.");
  const input = parse(BusinessUpdate, req.body);
  const [updated] = await db
    .update(businessesTable)
    .set({
      ...input,
      vatNumber: input.vatNumber === undefined ? undefined : input.vatNumber,
      address: input.address === undefined ? undefined : input.address,
      companyNumber: input.companyNumber === undefined ? undefined : input.companyNumber,
    })
    .where(eq(businessesTable.id, business.id))
    .returning();
  await audit(req, "business.update", "business", business.id, { fields: Object.keys(input) });
  res.json(businessDto(updated, role!));
});

// --- Customers and suppliers -------------------------------------------------

router.get("/contacts", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const kind = queryString(req, "kind");
  const rows = await db
    .select()
    .from(clientsTable)
    .where(eq(clientsTable.businessId, business.id))
    .orderBy(asc(clientsTable.name));
  res.json(
    rows
      .filter((c) => !kind || c.kind === kind || c.kind === "both")
      .filter((c) => queryString(req, "includeArchived") === "true" || !c.archived)
      .map(contactDto),
  );
});

router.post("/contacts", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(ContactInput, req.body);
  const [created] = await db
    .insert(clientsTable)
    .values({ ...input, email: input.email || null, businessId: business.id })
    .returning();
  await audit(req, "contact.create", "contact", created.id);
  res.status(201).json(contactDto(created));
});

router.patch("/contacts/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(ContactUpdate, req.body);
  const [updated] = await db
    .update(clientsTable)
    .set({ ...input, email: input.email === undefined ? undefined : input.email || null })
    .where(and(eq(clientsTable.id, paramId(req)), eq(clientsTable.businessId, business.id)))
    .returning();
  if (!updated) throw notFound("Contact");
  await audit(req, "contact.update", "contact", updated.id, { fields: Object.keys(input) });
  res.json(contactDto(updated));
});

// --- Beta invites (administrators only) -------------------------------------

router.get("/admin/invites", requireAdmin, async (_req, res) => {
  const rows = await db.select().from(betaInvitesTable).orderBy(desc(betaInvitesTable.createdAt));
  res.json(rows);
});

router.post("/admin/invites", requireAdmin, async (req, res) => {
  const input = parse(InviteInput, req.body);
  const [row] = await db
    .insert(betaInvitesTable)
    .values({ email: input.email, note: input.note ?? null })
    .onConflictDoUpdate({ target: betaInvitesTable.email, set: { revoked: false } })
    .returning();
  await audit(req, "invite.create", "beta_invite", row.id, { email: row.email });
  res.status(201).json(row);
});

router.post("/admin/invites/:id/revoke", requireAdmin, async (req, res) => {
  const [row] = await db
    .update(betaInvitesTable)
    .set({ revoked: true })
    .where(eq(betaInvitesTable.id, paramId(req)))
    .returning();
  if (!row) throw notFound("Invite");
  await audit(req, "invite.revoke", "beta_invite", row.id, { email: row.email });
  res.json(row);
});

export default router;
