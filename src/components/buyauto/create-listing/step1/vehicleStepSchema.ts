import { z } from "zod";

import { zBody, zFuel, zGearbox, zYearFor, isCantonCode, TITLE_SUFFIX_MAX } from "@/lib/buyauto/listingContract";
import type { ListingData } from "@/lib/buyauto/types";
import type { VehicleStepFormValues } from "./VehicleBasicsSection";

/**
 * Step 1 (Fahrzeug): the form's schema and its values from the wizard data.
 * Moved here from Step1Form.tsx so that the wizard's resume check
 * (wizardResume.ts) applies exactly the rules the form applies. Free of React
 * and Supabase, so tests can import it.
 */

// Step 1's fields. Only the Baujahr floor depends on the seller (vehicleStepSchemaFor).
const vehicleStepShape = {
  vin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v.length === 0 || /^[A-Z0-9]{17}$/.test(v), "VIN muss 17 Zeichen (A-Z, 0-9) haben"),

  make_id: z.string().min(1, "Marke ist erforderlich"),
  model_id: z.string().min(1, "Modell ist erforderlich"),
  variant_id: z.string().optional(),

  year: zYearFor("private"),
  km: z.number().int().min(0, "Kilometerstand ist erforderlich"),

  fuel: zFuel,
  gearbox: zGearbox,
  body: zBody,

  location: z.string().min(1, "Standort ist erforderlich"),
  canton_code: z.string().refine(isCantonCode, "Bitte wähle deinen Ort aus der Liste, damit der Kanton erkannt wird."),

  power_hp: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z
      .number({ required_error: "Leistung ist erforderlich", invalid_type_error: "Leistung ist erforderlich" })
      .int()
      .min(1, "Leistung ist erforderlich")
      .max(2000, "Bitte eine gültige Leistung eingeben")
  ),

  drivetrain: z.string().min(1, "Antrieb ist erforderlich"),

  first_registration: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Bitte im Format YYYY-MM")
    .nullable()
    .optional(),

  description: z.string().max(2000, "Maximal 2000 Zeichen").optional(),

  // Freitext hinter dem generierten Titel ("... | Frisch ab MFK"). Die 50er-
  // Grenze gilt zusätzlich serverseitig (DB-CHECK listings_title_suffix_len).
  title_suffix: z.string().max(TITLE_SUFFIX_MAX, `Maximal ${TITLE_SUFFIX_MAX} Zeichen`).optional(),
};

const vehicleStepSchemas = {
  private: z.object(vehicleStepShape),
  // Same fields in the same order (the spread keeps year in place, so the
  // missing-fields toast lists it where it always did); only the floor differs.
  garage: z.object({ ...vehicleStepShape, year: zYearFor("garage") }),
};

/**
 * Step 1's schema for a seller type (wizardSellerType): a garage may enter a
 * Baujahr from YEAR_MIN_GARAGE, everyone else from YEAR_MIN, with the same
 * messages. Anything but "garage" gets the private rule, as in listings_year_check.
 */
export function vehicleStepSchemaFor(sellerType: string | null | undefined) {
  return sellerType === "garage" ? vehicleStepSchemas.garage : vehicleStepSchemas.private;
}

/** The form's starting values for the wizard data (its defaultValues). */
export function vehicleStepDefaults(data: Partial<ListingData>): VehicleStepFormValues {
  const defaultYear =
    typeof data.year === "number" && Number.isFinite(data.year) ? data.year : new Date().getFullYear();

  return {
    vin: (data as any).vin || "",

    make_id: (data as any).make_id || "",
    model_id: (data as any).model_id || "",
    variant_id: (data as any).variant_id || "",

    year: Number.isFinite(Number(data.year)) && Number(data.year) > 0 ? Number(data.year) : defaultYear,
    km: Number.isFinite(Number(data.km)) ? Number(data.km) : (Number.isFinite(Number((data as any).mileage)) ? Number((data as any).mileage) : 0),

    fuel: (data as any).fuel || "",
    gearbox: (data as any).gearbox || "",
    body: (data as any).body || "",

    location: (data as any).location || "",
    canton_code: (data as any).canton_code || "",

    power_hp: Number.isFinite(Number((data as any).power_hp)) && Number((data as any).power_hp) > 0 ? Number((data as any).power_hp) : undefined,
    drivetrain: typeof (data as any).drivetrain === "string" ? (data as any).drivetrain : "",
    first_registration: typeof (data as any).first_registration === "string" ? (data as any).first_registration : null,

    description: data.description || "",
    title_suffix: typeof (data as any).title_suffix === "string" ? (data as any).title_suffix : "",
  };
}
