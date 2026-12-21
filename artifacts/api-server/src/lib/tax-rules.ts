/**
 * UK tax rules used for ESTIMATES only. Every figure here is configurable per
 * tax year and must be re-checked against GOV.UK each year before release.
 *
 * Sources checked 2026-12-21:
 *  - Simplified expenses for vehicles (self-employed): gov.uk/simpler-income-tax-simplified-expenses/vehicles
 *    2026-27: cars and goods vehicles 55p first 10,000 business miles, 25p after;
 *    motorcycles 24p. (45p first 10,000 for 2011-12 to 2025-26.)
 *    Bicycles are NOT covered by simplified expenses for the self-employed.
 *  - Approved Mileage Allowance Payments (employees/directors using their own
 *    vehicle): cars/vans same 55p/25p from 2026-27, motorcycles 24p, bicycles 20p.
 *  - Income tax and Class 4 NI (England, Wales, NI) 2024-25 to 2026-27:
 *    personal allowance £12,570 (tapered above £100,000), basic rate 20% on the
 *    first £37,700 above it, higher 40% to £125,140, additional 45%;
 *    Class 4 6% between £12,570 and £50,270, 2% above. Class 2 no longer
 *    compulsory from 2024-25.
 *  - Corporation tax from 1 April 2023: 19% small profits rate up to £50,000,
 *    25% main rate above £250,000, marginal relief between (fraction 3/200).
 *  - VAT registration threshold: £90,000 (from 1 April 2024).
 */
import type { VehicleType } from "@workspace/contracts";

export const RULES_VERIFIED_AT = "2026-12-21";
export const VAT_REGISTRATION_THRESHOLD_PENCE = 90_000_00;

type MileageBand = { firstBandPence: number; secondBandPence: number; bandMiles: number };

const CAR_VAN_RATES: Record<string, MileageBand> = {
  "2026-27": { firstBandPence: 55, secondBandPence: 25, bandMiles: 10_000 },
};
const DEFAULT_CAR_VAN: MileageBand = { firstBandPence: 45, secondBandPence: 25, bandMiles: 10_000 };
const LATEST_CONFIRMED_YEAR = "2026-27";

export function carVanRates(taxYear: string): { rates: MileageBand; confirmed: boolean } {
  if (CAR_VAN_RATES[taxYear]) return { rates: CAR_VAN_RATES[taxYear], confirmed: true };
  if (taxYear > LATEST_CONFIRMED_YEAR) {
    return { rates: CAR_VAN_RATES[LATEST_CONFIRMED_YEAR], confirmed: false };
  }
  return { rates: DEFAULT_CAR_VAN, confirmed: taxYear >= "2011-12" };
}

export const MOTORCYCLE_RATE_PENCE = 24;
export const BICYCLE_AMAP_RATE_PENCE = 20;

export type VehicleClass = "car_van" | "motorcycle" | "bicycle";

export function vehicleClass(type: VehicleType): VehicleClass {
  switch (type) {
    case "car":
    case "electric_car":
    case "van":
    case "electric_van":
      return "car_van";
    case "motorcycle":
    case "scooter":
      return "motorcycle";
    case "bicycle":
    case "e_bicycle":
      return "bicycle";
  }
}

export interface MileageClaimInput {
  vehicleId: string | null;
  vehicleName: string;
  vehicleType: VehicleType | "unspecified";
  claimMethod: "simplified_mileage" | "actual_costs" | "undecided";
  businessMiles: number;
}

export interface MileageClaimResult {
  vehicleId: string | null;
  vehicleName: string;
  vehicleType: VehicleType | "unspecified";
  businessMiles: number;
  claimable: boolean;
  estimatedClaimPence: number;
  method: string;
  explanation: string;
}

/**
 * Estimate mileage claims for one tax year, per vehicle.
 *
 * For sole traders/partnerships this is the simplified expenses flat rate.
 * For limited companies it is the AMAP amount the company could reimburse tax
 * free to a director/employee using their OWN vehicle; it is not a deduction
 * the app adds to company profit automatically.
 *
 * The 10,000-mile car/van band is applied across all cars and vans combined,
 * which is the cautious reading (it can only under-state, never over-state).
 */
export function estimateMileageClaims(
  businessType: string,
  taxYear: string,
  inputs: MileageClaimInput[],
): { lines: MileageClaimResult[]; notes: string[] } {
  const notes: string[] = [];
  const company = businessType === "limited_company";
  const { rates, confirmed } = carVanRates(taxYear);
  if (!confirmed) {
    notes.push(
      `HMRC mileage rates for ${taxYear} have not been confirmed in LECOVA yet; the latest confirmed rates are shown and must be checked.`,
    );
  }
  let carVanMilesUsed = 0;
  const lines = inputs.map((input): MileageClaimResult => {
    const base = {
      vehicleId: input.vehicleId,
      vehicleName: input.vehicleName,
      vehicleType: input.vehicleType,
      businessMiles: input.businessMiles,
    };
    if (input.vehicleType === "unspecified") {
      return {
        ...base,
        claimable: false,
        estimatedClaimPence: 0,
        method: "none",
        explanation:
          "No vehicle is linked to these journeys, so no rate can be applied. Link journeys to a vehicle to see an estimate.",
      };
    }
    if (!company && input.claimMethod === "actual_costs") {
      return {
        ...base,
        claimable: false,
        estimatedClaimPence: 0,
        method: "actual_costs",
        explanation:
          "This vehicle is set to claim actual costs (fuel, repairs, insurance, capital allowances), so a mileage rate is not added. Its running costs are counted from your expense records instead.",
      };
    }
    const cls = vehicleClass(input.vehicleType);
    if (cls === "bicycle") {
      if (!company) {
        return {
          ...base,
          claimable: false,
          estimatedClaimPence: 0,
          method: "not_available",
          explanation:
            "Simplified mileage rates for the self-employed cover cars, goods vehicles and motorcycles only, not bicycles or e-bikes. You may be able to claim the actual business costs of the bike instead. Check with HMRC guidance or an accountant.",
        };
      }
      const pence = Math.round(input.businessMiles * BICYCLE_AMAP_RATE_PENCE);
      return {
        ...base,
        claimable: true,
        estimatedClaimPence: pence,
        method: "amap",
        explanation: `AMAP bicycle rate of ${BICYCLE_AMAP_RATE_PENCE}p per business mile, if the bike is privately owned and the company reimburses the journeys.`,
      };
    }
    if (cls === "motorcycle") {
      const pence = Math.round(input.businessMiles * MOTORCYCLE_RATE_PENCE);
      return {
        ...base,
        claimable: true,
        estimatedClaimPence: pence,
        method: company ? "amap" : "simplified_mileage",
        explanation: `${MOTORCYCLE_RATE_PENCE}p per business mile for motorcycles${
          input.vehicleType === "scooter" ? " (applies to motor scooters and mopeds, not pedal or kick scooters)" : ""
        }.${company ? " AMAP amount if privately owned and reimbursed by the company." : ""}`,
      };
    }
    const remainingBand = Math.max(0, rates.bandMiles - carVanMilesUsed);
    const firstMiles = Math.min(input.businessMiles, remainingBand);
    const secondMiles = input.businessMiles - firstMiles;
    carVanMilesUsed += input.businessMiles;
    const pence = Math.round(firstMiles * rates.firstBandPence + secondMiles * rates.secondBandPence);
    return {
      ...base,
      claimable: true,
      estimatedClaimPence: pence,
      method: company ? "amap" : "simplified_mileage",
      explanation: `${firstMiles.toLocaleString("en-GB")} miles at ${rates.firstBandPence}p${
        secondMiles > 0 ? ` and ${secondMiles.toLocaleString("en-GB")} miles at ${rates.secondBandPence}p` : ""
      } (${taxYear} rates; the ${rates.bandMiles.toLocaleString("en-GB")}-mile band is shared across all cars and vans).${
        company ? " AMAP amount if privately owned and reimbursed by the company." : ""
      }`,
    };
  });
  if (!company && lines.some((l) => l.method === "simplified_mileage")) {
    notes.push(
      "When you use simplified mileage for a vehicle you cannot also claim its fuel, repairs, insurance or road tax. LECOVA treats those costs as not allowable for that vehicle. Parking and tolls can still be claimed.",
      "Once you use simplified mileage or capital allowances for a vehicle, HMRC expects you to keep the same method while you use that vehicle in the business.",
    );
  }
  if (lines.some((l) => l.vehicleType !== "unspecified" && !l.claimable)) {
    notes.push("Some vehicles have no mileage-rate estimate. See the explanation on each line.");
  }
  if (company) {
    notes.push(
      "Limited companies cannot use simplified expenses. Mileage figures show the tax-free amount the company could reimburse a director or employee for their own vehicle, and are not deducted automatically.",
    );
  }
  return { lines, notes };
}

// ---------------------------------------------------------------------------
// Income tax + Class 4 NI estimate (sole traders, England/Wales/NI only)
// ---------------------------------------------------------------------------

const INCOME_TAX_YEARS = new Set(["2024-25", "2025-26", "2026-27"]);

export function estimateSoleTraderTax(
  taxYear: string,
  profitPence: number,
  region: string,
): { available: boolean; lines: { label: string; pence: number }[]; totalPence: number; assumptions: string[] } {
  const assumptions = [
    "Assumes this business profit is your only income, with no other income, pension contributions, Gift Aid, student loan, Marriage Allowance or losses brought forward.",
    "Payments on account, Class 2 voluntary contributions and any High Income Child Benefit Charge are not included.",
    `Rates last checked ${RULES_VERIFIED_AT}. This is an estimate to help you plan, not your actual tax bill.`,
  ];
  if (region === "scotland") {
    return {
      available: false,
      lines: [],
      totalPence: 0,
      assumptions: ["Scottish income tax bands are different and are not estimated by LECOVA yet. Class 4 NI is the same across the UK."],
    };
  }
  if (!INCOME_TAX_YEARS.has(taxYear)) {
    return { available: false, lines: [], totalPence: 0, assumptions: [`Tax rates for ${taxYear} are not configured in LECOVA.`] };
  }
  const profit = Math.max(0, profitPence);
  const PA = 12_570_00;
  const taper = Math.max(0, Math.floor((profit - 100_000_00) / 2));
  const allowance = Math.max(0, PA - taper);
  const taxable = Math.max(0, profit - allowance);
  const basicBand = 37_700_00;
  const higherLimit = 125_140_00;
  const basic = Math.min(taxable, basicBand);
  // Additional rate applies to taxable income above £125,140.
  const higher = Math.min(Math.max(0, taxable - basicBand), higherLimit - basicBand);
  const additional = Math.max(0, taxable - basic - higher);
  const incomeTax = Math.round(basic * 0.2 + higher * 0.4 + additional * 0.45);
  const lpl = 12_570_00;
  const upl = 50_270_00;
  const class4 = Math.round(Math.max(0, Math.min(profit, upl) - lpl) * 0.06 + Math.max(0, profit - upl) * 0.02);
  return {
    available: true,
    lines: [
      { label: "Personal allowance used", pence: Math.min(profit, allowance) },
      { label: "Income tax (estimate)", pence: incomeTax },
      { label: "Class 4 National Insurance (estimate)", pence: class4 },
    ],
    totalPence: incomeTax + class4,
    assumptions,
  };
}

// ---------------------------------------------------------------------------
// Corporation tax estimate (limited companies)
// ---------------------------------------------------------------------------

export function estimateCorporationTax(profitPence: number): {
  available: boolean;
  lines: { label: string; pence: number }[];
  totalPence: number;
  assumptions: string[];
} {
  const profit = Math.max(0, profitPence);
  const lower = 50_000_00;
  const upper = 250_000_00;
  let tax: number;
  if (profit <= lower) tax = profit * 0.19;
  else if (profit >= upper) tax = profit * 0.25;
  else tax = profit * 0.25 - ((upper - profit) * 3) / 200;
  return {
    available: true,
    lines: [{ label: "Corporation tax (estimate)", pence: Math.round(tax) }],
    totalPence: Math.round(tax),
    assumptions: [
      "Assumes a 12-month accounting period starting on or after 1 April 2023, no associated companies, and that recorded profit equals taxable profit (no capital allowances, disallowable items or losses adjusted).",
      "Directors' salaries and dividends are not modelled. Corporation tax is due 9 months and 1 day after the period end.",
      `Rates last checked ${RULES_VERIFIED_AT}. This is an estimate, not a CT600 computation.`,
    ],
  };
}
