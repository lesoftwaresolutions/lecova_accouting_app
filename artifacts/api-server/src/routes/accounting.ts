import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  CreateMileageBody,
  CreateTransactionBody,
  GetDashboardResponse,
  GetSelfAssessmentParams,
  GetSelfAssessmentResponse,
  ListMileageQueryParams,
  ListMileageResponse,
  ListTransactionsQueryParams,
  ListTransactionsResponse,
} from "@workspace/api-zod";
import {
  businessesTable,
  db,
  mileageLogsTable,
  transactionsTable,
} from "@workspace/db";

const router: IRouter = Router();
const DEMO_TAX_YEAR = "2025-26";

type DemoBusiness = typeof businessesTable.$inferSelect;

async function getDemoBusiness(): Promise<DemoBusiness> {
  const [existing] = await db.select().from(businessesTable).limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(businessesTable)
    .values({
      name: "Rider & Co.",
      type: "sole_trader",
      vatRegistered: false,
    })
    .returning();

  await db.insert(transactionsTable).values([
    {
      businessId: created.id,
      kind: "income",
      date: "2026-03-28",
      source: "Platform payout",
      description: "Delivery platform payouts",
      amount: "18400",
      category: "Turnover",
      allowable: false,
      taxYear: DEMO_TAX_YEAR,
    },
    {
      businessId: created.id,
      kind: "expense",
      date: "2026-02-14",
      source: "Bank",
      description: "Phone & data",
      amount: "340",
      category: "Phone, internet & office costs",
      allowable: true,
      taxYear: DEMO_TAX_YEAR,
    },
    {
      businessId: created.id,
      kind: "expense",
      date: "2025-11-08",
      source: "Bank",
      description: "PPE and insurance extras",
      amount: "180",
      category: "Insurance & protective clothing",
      allowable: true,
      taxYear: DEMO_TAX_YEAR,
    },
    {
      businessId: created.id,
      kind: "expense",
      date: "2025-08-21",
      source: "Bank",
      description: "Other allowable costs",
      amount: "220",
      category: "Other allowable costs",
      allowable: true,
      taxYear: DEMO_TAX_YEAR,
    },
  ]);

  await db.insert(mileageLogsTable).values({
    businessId: created.id,
    date: "2026-03-31",
    purpose: "Delivery work",
    miles: "6200",
    rateUsed: "0.45",
    amountClaimed: "2790",
    taxYear: DEMO_TAX_YEAR,
  });

  return created;
}

function numberValue(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

function daysUntilDeadline(): number {
  const deadline = new Date("2027-01-31T23:59:59Z").getTime();
  return Math.max(0, Math.ceil((deadline - Date.now()) / 86400000));
}

router.get("/dashboard", async (_req, res): Promise<void> => {
  const business = await getDemoBusiness();
  const transactions = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.businessId, business.id),
        eq(transactionsTable.taxYear, DEMO_TAX_YEAR),
      ),
    )
    .orderBy(desc(transactionsTable.date));
  const mileage = await db
    .select()
    .from(mileageLogsTable)
    .where(
      and(
        eq(mileageLogsTable.businessId, business.id),
        eq(mileageLogsTable.taxYear, DEMO_TAX_YEAR),
      ),
    );

  const turnover = transactions
    .filter((item) => item.kind === "income")
    .reduce((total, item) => total + numberValue(item.amount), 0);
  const expenses =
    transactions
      .filter((item) => item.kind === "expense" && item.allowable)
      .reduce((total, item) => total + numberValue(item.amount), 0) +
    mileage.reduce((total, item) => total + numberValue(item.amountClaimed), 0);
  const recentActivity = [
    ...transactions.slice(0, 4).map((item) => ({
      id: item.id,
      label: item.description,
      detail: item.category,
      date: item.date,
      amount: numberValue(item.amount),
      kind: item.kind as "income" | "expense",
    })),
    ...mileage.slice(0, 2).map((item) => ({
      id: item.id,
      label: item.purpose,
      detail: `${numberValue(item.miles).toLocaleString("en-GB")} miles at £${numberValue(item.rateUsed).toFixed(2)}`,
      date: item.date,
      amount: numberValue(item.amountClaimed),
      kind: "mileage" as const,
    })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);

  res.json(
    GetDashboardResponse.parse({
      taxYear: DEMO_TAX_YEAR,
      turnover,
      expenses,
      profit: turnover - expenses,
      deadlineDays: daysUntilDeadline(),
      mileageMiles: mileage.reduce((total, item) => total + numberValue(item.miles), 0),
      mileageClaim: mileage.reduce(
        (total, item) => total + numberValue(item.amountClaimed),
        0,
      ),
      vatProgress: Math.min(100, Math.round((turnover / 90000) * 100)),
      recentActivity,
    }),
  );
});

router.get("/transactions", async (req, res): Promise<void> => {
  const parsed = ListTransactionsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const business = await getDemoBusiness();
  const filters = [
    eq(transactionsTable.businessId, business.id),
    eq(transactionsTable.taxYear, parsed.data.taxYear ?? DEMO_TAX_YEAR),
  ];
  if (parsed.data.kind) filters.push(eq(transactionsTable.kind, parsed.data.kind));

  const rows = await db
    .select()
    .from(transactionsTable)
    .where(and(...filters))
    .orderBy(desc(transactionsTable.date));
  res.json(
    ListTransactionsResponse.parse(
      rows.map((item) => ({
        id: item.id,
        kind: item.kind,
        date: item.date,
        description: item.description,
        category: item.category,
        amount: numberValue(item.amount),
        taxYear: item.taxYear,
        allowable: item.allowable,
        source: item.source,
      })),
    ),
  );
});

router.post("/transactions", async (req, res): Promise<void> => {
  const parsed = CreateTransactionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const business = await getDemoBusiness();
  const [created] = await db
    .insert(transactionsTable)
    .values({
      businessId: business.id,
      kind: parsed.data.kind,
      date: parsed.data.date,
      description: parsed.data.description,
      category: parsed.data.category,
      amount: String(parsed.data.amount),
      taxYear: parsed.data.taxYear,
      allowable: parsed.data.allowable ?? true,
      source: parsed.data.source ?? null,
    })
    .returning();
  res.status(201).json({
    id: created.id,
    kind: created.kind,
    date: created.date,
    description: created.description,
    category: created.category,
    amount: numberValue(created.amount),
    taxYear: created.taxYear,
    allowable: created.allowable,
    source: created.source,
  });
});

router.get("/mileage", async (req, res): Promise<void> => {
  const parsed = ListMileageQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const business = await getDemoBusiness();
  const rows = await db
    .select()
    .from(mileageLogsTable)
    .where(
      and(
        eq(mileageLogsTable.businessId, business.id),
        eq(mileageLogsTable.taxYear, parsed.data.taxYear ?? DEMO_TAX_YEAR),
      ),
    )
    .orderBy(desc(mileageLogsTable.date));
  res.json(
    ListMileageResponse.parse(
      rows.map((item) => ({
        id: item.id,
        date: item.date,
        purpose: item.purpose,
        miles: numberValue(item.miles),
        rate: numberValue(item.rateUsed),
        amount: numberValue(item.amountClaimed),
        taxYear: item.taxYear,
      })),
    ),
  );
});

router.post("/mileage", async (req, res): Promise<void> => {
  const parsed = CreateMileageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const business = await getDemoBusiness();
  const rate = 0.45;
  const [created] = await db
    .insert(mileageLogsTable)
    .values({
      businessId: business.id,
      date: parsed.data.date,
      purpose: parsed.data.purpose,
      miles: String(parsed.data.miles),
      rateUsed: String(rate),
      amountClaimed: String(parsed.data.miles * rate),
      taxYear: parsed.data.taxYear,
    })
    .returning();
  res.status(201).json({
    id: created.id,
    date: created.date,
    purpose: created.purpose,
    miles: numberValue(created.miles),
    rate: numberValue(created.rateUsed),
    amount: numberValue(created.amountClaimed),
    taxYear: created.taxYear,
  });
});

router.get("/self-assessment/:taxYear", async (req, res): Promise<void> => {
  const parsed = GetSelfAssessmentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const business = await getDemoBusiness();
  const transactions = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.businessId, business.id),
        eq(transactionsTable.taxYear, parsed.data.taxYear),
      ),
    );
  const mileage = await db
    .select()
    .from(mileageLogsTable)
    .where(
      and(
        eq(mileageLogsTable.businessId, business.id),
        eq(mileageLogsTable.taxYear, parsed.data.taxYear),
      ),
    );

  const turnover = transactions
    .filter((item) => item.kind === "income")
    .reduce((total, item) => total + numberValue(item.amount), 0);
  const breakdown = new Map<string, number>();
  for (const item of transactions.filter(
    (transaction) => transaction.kind === "expense" && transaction.allowable,
  )) {
    breakdown.set(
      item.category,
      (breakdown.get(item.category) ?? 0) + numberValue(item.amount),
    );
  }
  breakdown.set(
    "Car, van & travel (mileage)",
    (breakdown.get("Car, van & travel (mileage)") ?? 0) +
      mileage.reduce((total, item) => total + numberValue(item.amountClaimed), 0),
  );
  const expenseBreakdown = [...breakdown.entries()]
    .filter(([, amount]) => amount > 0)
    .map(([category, amount]) => ({ category, amount }));
  const totalExpenses = expenseBreakdown.reduce((total, item) => total + item.amount, 0);
  const result = {
    taxYear: parsed.data.taxYear,
    periodStart: `06/04/${parsed.data.taxYear.slice(0, 4)}`,
    periodEnd: `05/04/${Number(parsed.data.taxYear.slice(0, 4)) + 1}`,
    turnover,
    totalExpenses,
    profit: turnover - totalExpenses,
    expenseBreakdown,
    boxMappings: [
      { box: "15", label: "Turnover", amount: turnover },
      { box: "20", label: "Total allowable expenses", amount: totalExpenses },
      { box: "31", label: "Net profit", amount: turnover - totalExpenses },
    ],
    disclaimer:
      "These figures are calculated from the records you entered. Review them and enter them yourself into HMRC's Self Assessment online service or give them to your accountant. This is not tax advice and this app does not submit anything to HMRC.",
  };
  res.json(GetSelfAssessmentResponse.parse(result));
});

export default router;