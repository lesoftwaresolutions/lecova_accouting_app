import { EXPENSE_CATEGORIES } from "@workspace/contracts";

/** Keyword-based category suggestions. Always editable by the user. */
const EXPENSE_RULES: [RegExp, string][] = [
  [/\b(shell|bp|esso|texaco|gulf|jet|murco|petrol|diesel|unleaded|fuel|pod ?point|ionity|instavolt|gridserve|tesla|charging|chargepoint|osprey|bp pulse)\b/i, "Vehicle fuel and charging"],
  [/\b(kwik ?fit|halfords|garage|mot\b|tyre|tyres|service|repair|mechanic|bike shop|evans cycles|parts)\b/i, "Vehicle repairs and servicing"],
  [/\b(dvla|parking|ringgo|paybyphone|justpark|congestion|ulez|toll|dart ?charge)\b/i, "Vehicle tax, MOT and parking"],
  [/\b(insurance|insure|aviva|admiral|zego|direct line|axa|hiscox|simply business|policy)\b/i, "Vehicle insurance"],
  [/\b(ee|vodafone|o2|three|giffgaff|voxi|lebara|bt|sky|virgin media|talktalk|plusnet|broadband|sim|phone|mobile)\b/i, "Phone, internet & office costs"],
  [/\b(staples|ryman|stationery|printer|ink|postage|royal mail|post office)\b/i, "Phone, internet & office costs"],
  [/\b(uber|deliveroo|just ?eat|stuart|gophr|amazon flex|evri).*(fee|commission|charge)\b/i, "Platform fees and commissions"],
  [/\b(bank charge|monthly fee|overdraft|interest charge|stripe fee|sumup|paypal fee|card fee)\b/i, "Bank and finance charges"],
  [/\b(accountant|accountancy|solicitor|legal|bookkeep)\b/i, "Accountancy and legal fees"],
  [/\b(google ads|facebook ads|meta ads|advert|marketing|flyers|vistaprint)\b/i, "Advertising and marketing"],
  [/\b(adobe|microsoft|google workspace|xero|dropbox|software|subscription|apple\.com|icloud)\b/i, "Subscriptions and software"],
  [/\b(screwfix|toolstation|wickes|b&q|travis perkins|tools?|delivery bag|helmet|hi[- ]?vis|ppe|gloves|thermal bag)\b/i, "Equipment and delivery gear"],
  [/\b(train|rail|trainline|tfl|bus|coach|taxi|hotel|travelodge|premier inn)\b/i, "Travel"],
  [/\b(rent|rates|electric|electricity|gas|water|octopus|british gas|edf|eon)\b/i, "Rent, rates, power and insurance"],
  [/\b(restaurant|pub|bar|client lunch|entertain)\b/i, "Business entertainment"],
];

const PLATFORM_INCOME = /\b(uber ?(eats|bv|portier|payments)?|deliveroo|roofoods|just ?eat|takeaway\.com|stuart|gophr|amazon flex|evri|dpd|yodel|beelivery|gorillas|getir|snappy)\b/i;

export function suggestExpenseCategory(text: string): string | null {
  for (const [re, category] of EXPENSE_RULES) if (re.test(text)) return category;
  return null;
}

export function looksLikePlatformIncome(text: string): boolean {
  return PLATFORM_INCOME.test(text);
}

export function suggestIncomeCategory(text: string): string | null {
  if (looksLikePlatformIncome(text)) return "Platform earnings";
  if (/\b(refund|transfer from|savings|loan|hmrc|tax refund|salary|wages|pension|benefit|dwp|universal credit)\b/i.test(text)) {
    return "Not business income";
  }
  return null;
}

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
