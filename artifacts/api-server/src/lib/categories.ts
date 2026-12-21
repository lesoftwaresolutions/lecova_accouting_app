import { EXPENSE_CATEGORIES } from "@workspace/contracts";

export { looksLikePlatformIncome, suggestExpenseCategory, suggestIncomeCategory } from "@workspace/doc-parsing";

/** Default allowable flag for a category name. Unknown categories default to allowable. */
export function defaultAllowable(category: string): boolean {
  const found = EXPENSE_CATEGORIES.find((c) => c.value === category);
  return found ? found.allowable : true;
}

export function categoryGroup(category: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.value === category)?.group ?? "Other allowable business expenses";
}

/** Vehicle running costs that are replaced by a simplified mileage claim. */
export const MILEAGE_REPLACED_CATEGORIES = new Set([
  "Vehicle fuel and charging",
  "Vehicle repairs and servicing",
  "Vehicle insurance",
]);
