import type { PlatformStatementSuggestion } from "@workspace/contracts";
import { findAmounts, parseUkDate } from "./parse-common";

/** Delivery platform statement fields, when they are labelled clearly. */
export function parsePlatformStatement(text: string): PlatformStatementSuggestion {
  const grab = (re: RegExp) => {
    for (const line of text.split("\n")) {
      if (re.test(line)) {
        const a = findAmounts(line);
        if (a.length) return Math.abs(a[a.length - 1].pence) / 100;
      }
    }
    return null;
  };
  const platform: PlatformStatementSuggestion["platform"] = /uber/i.test(text) ? "uber_eats" : /deliveroo|roofoods/i.test(text) ? "deliveroo" : /just\s?eat/i.test(text) ? "just_eat" : "other";
  const dates: string[] = [];
  for (const line of text.split("\n")) {
    // Every date on the line: a period is often written "01/09/2025 - 07/09/2025".
    let rest = line;
    for (let d = parseUkDate(rest); d && dates.length <= 20; d = parseUkDate(rest)) {
      dates.push(d.date);
      rest = rest.slice(d.index + d.length);
    }
    if (dates.length > 20) break;
  }
  dates.sort();
  return {
    platform,
    periodStart: dates[0] ?? null,
    periodEnd: dates[dates.length - 1] ?? null,
    grossEarnings: grab(/\b(fares?|delivery\s+fees?|gross\s+earnings|total\s+earnings|earnings|order\s+fees)\b/i),
    tips: grab(/\btips?\b/i),
    bonuses: grab(/\b(bonus|boost|incentive|promotion|quest|surge)\b/i),
    fees: grab(/\b(service\s+fee|commission|platform\s+fee|booking\s+fee)\b/i),
    adjustments: grab(/\badjustments?\b/i),
    payout: grab(/\b(total\s+paid|payout|paid\s+to\s+you|net\s+pay|amount\s+transferred|you\s+received|total\s+payout)\b/i),
    warnings: ["Platform statement layouts vary. Check every figure against your statement before saving."],
  };
}
