// Express side of the parity check: runs the API server's engine against the
// parity database (a copy of the same dummy rows). See run.sh.
import { readFileSync, writeFileSync } from "node:fs";
import { db, businessesTable, pool } from "../../../../lib/db/src/index.ts";
import * as L from "../../../../artifacts/api-server/src/services/ledger.ts";
import { answerQuestion } from "../../../../artifacts/api-server/src/services/assistant.ts";
import { legacyDashboard, legacySelfAssessment } from "../../../../artifacts/api-server/src/services/legacy-reports.ts";
import { periodForBusiness, taxYearRange, todayISO } from "../../../../artifacts/api-server/src/lib/periods.ts";

const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8"));
const out: Record<string, unknown> = {};
for (const id of ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"]) {
  const b = (await db.select().from(businessesTable)).find((x) => x.id === id)!;
  for (const [, path, q] of cases) {
    const u = new URL("http://x" + path);
    const ty = u.searchParams.get("taxYear");
    const def = periodForBusiness(b, todayISO());
    const r = ty ? taxYearRange(ty) : { from: u.searchParams.get("from") ?? def.from, to: u.searchParams.get("to") ?? def.to };
    let v: unknown;
    if (u.pathname === "/dashboard") v = await L.dashboard(b);
    else if (u.pathname === "/legacy/dashboard") v = legacyDashboard(await L.dashboard(b));
    else if (u.pathname === "/profit-and-loss") v = await L.profitAndLoss(b, r.from, r.to);
    else if (u.pathname === "/cash-flow") v = await L.cashFlow(b, r.from, r.to);
    else if (u.pathname === "/tax-summary") v = await L.taxSummary(b, ty!);
    else if (u.pathname === "/mileage-summary") v = await L.mileageSummary(b, ty!);
    else if (u.pathname.startsWith("/legacy/self-assessment/")) v = legacySelfAssessment(b, await L.taxSummary(b, u.pathname.split("/").pop()!));
    else if (u.pathname === "/assistant") v = await answerQuestion(b, q);
    out[id + " " + path + (q ? " " + q : "")] = JSON.parse(JSON.stringify(v));
  }
}
writeFileSync(process.env.OUT_DIR + "/express.json", JSON.stringify(out, null, 1));
await pool.end();
console.log("express cases", Object.keys(out).length);
