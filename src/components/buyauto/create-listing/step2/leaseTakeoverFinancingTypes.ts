import { z } from "zod";

export const leaseTakeoverFinancingSchema = z.object({
  price_per_month_chf: z.number().min(1, "Monatliche Rate ist erforderlich"),
  remaining_months: z.number().min(1, "Restlaufzeit muss mindestens 1 Monat betragen"),
  deposit_chf: z.number().min(0, "Kaution kann nicht negativ sein"),
  remaining_km: z.number().min(0, "Verbleibende KM muss mindestens 0 sein").optional(),
});

export type LeaseTakeoverFinancingForm = z.infer<typeof leaseTakeoverFinancingSchema>;

export function calculateRemainingMonths(endDate: Date, now: Date = new Date()): number {
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth();
  const endYear = endDate.getFullYear();
  const endMonth = endDate.getMonth();

  let months = (endYear - nowYear) * 12 + (endMonth - nowMonth);

  if (endDate.getDate() < now.getDate()) {
    months -= 1;
  }

  return months < 0 ? 0 : months;
}

export function toFiniteNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The legacy takeover form's values for the wizard data, as the form shows
 * them once loaded: its defaultValues, with the months a stored contract end
 * implies when no months are stored (the form's contract-end effect).
 */
export function leaseTakeoverFormDefaults(
  data: { price_per_month_chf?: unknown; remaining_months?: unknown; deposit_chf?: unknown; remaining_km?: unknown; contract_end_date?: unknown },
  now: Date = new Date()
): LeaseTakeoverFinancingForm {
  const values: LeaseTakeoverFinancingForm = {
    price_per_month_chf: toFiniteNumber(data.price_per_month_chf, 0),
    remaining_months: toFiniteNumber(data.remaining_months, 12),
    deposit_chf: toFiniteNumber(data.deposit_chf, 0),
    remaining_km: toFiniteNumber(data.remaining_km, 0),
  };
  const raw = data.contract_end_date;
  if (typeof raw === "string" && raw.length >= 10) {
    const parsed = new Date(`${raw.slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      values.remaining_months =
        typeof data.remaining_months === "number" && Number.isFinite(data.remaining_months)
          ? Number(data.remaining_months)
          : calculateRemainingMonths(parsed, now);
    }
  }
  return values;
}
