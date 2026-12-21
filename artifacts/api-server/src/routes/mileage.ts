import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, isNull, lte, type SQL } from "drizzle-orm";
import { JourneyInput, VehicleInput, VehicleUpdate } from "@workspace/contracts";
import { db, mileageLogsTable, vehiclesTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { journeyDto, vehicleDto } from "../lib/dto";
import { badRequest, notFound, paramId, parse, queryString } from "../lib/http";
import { assertLinksBelong } from "../lib/ownership";
import { currentTaxYear, isTaxYear, taxYearForDate, taxYearRange } from "../lib/periods";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { mileageSummary } from "../services/ledger";

const router: IRouter = Router();

// --- Vehicles ---------------------------------------------------------------

router.get("/vehicles", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const rows = await db.select().from(vehiclesTable).where(eq(vehiclesTable.businessId, business.id)).orderBy(asc(vehiclesTable.createdAt));
  res.json(rows.map(vehicleDto));
});

router.post("/vehicles", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(VehicleInput, req.body);
  const [row] = await db.insert(vehiclesTable).values({ ...input, businessId: business.id }).returning();
  await audit(req, "vehicle.create", "vehicle", row.id, { type: row.type, claimMethod: row.claimMethod });
  res.status(201).json(vehicleDto(row));
});

router.patch("/vehicles/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(VehicleUpdate, req.body);
  const [existing] = await db
    .select()
    .from(vehiclesTable)
    .where(and(eq(vehiclesTable.id, paramId(req)), eq(vehiclesTable.businessId, business.id)));
  if (!existing) throw notFound("Vehicle");
  const [row] = await db.update(vehiclesTable).set(input).where(eq(vehiclesTable.id, existing.id)).returning();
  await audit(req, "vehicle.update", "vehicle", row.id, {
    fields: Object.keys(input),
    claimMethod: input.claimMethod && input.claimMethod !== existing.claimMethod ? { from: existing.claimMethod, to: input.claimMethod } : undefined,
  });
  res.json(vehicleDto(row));
});

// --- Journeys ----------------------------------------------------------------

router.get("/journeys", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const filters: SQL[] = [eq(mileageLogsTable.businessId, business.id), isNull(mileageLogsTable.deletedAt)];
  const taxYear = queryString(req, "taxYear");
  if (taxYear) {
    if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
    const r = taxYearRange(taxYear);
    filters.push(gte(mileageLogsTable.date, r.from), lte(mileageLogsTable.date, r.to));
  }
  const vehicleId = queryString(req, "vehicleId");
  if (vehicleId) filters.push(eq(mileageLogsTable.vehicleId, vehicleId));
  const rows = await db.select().from(mileageLogsTable).where(and(...filters)).orderBy(desc(mileageLogsTable.date)).limit(2000);
  res.json(rows.map(journeyDto));
});

router.post("/journeys", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(JourneyInput, req.body);
  if (input.clientRef) {
    const [existing] = await db
      .select()
      .from(mileageLogsTable)
      .where(and(eq(mileageLogsTable.businessId, business.id), eq(mileageLogsTable.clientRef, input.clientRef)));
    if (existing) {
      res.status(200).json(journeyDto(existing));
      return;
    }
  }
  await assertLinksBelong(business.id, { vehicleId: input.vehicleId });
  const miles =
    input.miles ?? Math.round(((input.odometerEnd ?? 0) - (input.odometerStart ?? 0)) * 10) / 10;
  if (miles <= 0 || miles > 5000) throw badRequest("A single journey must be between 0 and 5,000 miles");
  const [row] = await db
    .insert(mileageLogsTable)
    .values({
      businessId: business.id,
      date: input.date,
      purpose: input.purpose,
      miles: String(miles),
      // Legacy columns: claims are calculated at report time, not stored.
      rateUsed: "0",
      amountClaimed: "0",
      taxYear: taxYearForDate(input.date),
      vehicleId: input.vehicleId ?? null,
      isBusiness: input.isBusiness,
      startLocation: input.startLocation ?? null,
      endLocation: input.endLocation ?? null,
      odometerStart: input.odometerStart == null ? null : String(input.odometerStart),
      odometerEnd: input.odometerEnd == null ? null : String(input.odometerEnd),
      notes: input.notes ?? null,
      clientRef: input.clientRef ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const [existing] = await db
      .select()
      .from(mileageLogsTable)
      .where(and(eq(mileageLogsTable.businessId, business.id), eq(mileageLogsTable.clientRef, input.clientRef ?? "")));
    res.status(200).json(journeyDto(existing));
    return;
  }
  await audit(req, "journey.create", "journey", row.id, { miles, date: row.date });
  res.status(201).json(journeyDto(row));
});

router.delete("/journeys/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const [row] = await db
    .update(mileageLogsTable)
    .set({ deletedAt: new Date() })
    .where(and(eq(mileageLogsTable.id, paramId(req)), eq(mileageLogsTable.businessId, business.id), isNull(mileageLogsTable.deletedAt)))
    .returning();
  if (!row) throw notFound("Journey");
  await audit(req, "journey.delete", "journey", row.id, { miles: row.miles });
  res.status(204).end();
});

router.get("/mileage/summary", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const taxYear = queryString(req, "taxYear") ?? currentTaxYear();
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  res.json(await mileageSummary(business, taxYear));
});

export default router;
