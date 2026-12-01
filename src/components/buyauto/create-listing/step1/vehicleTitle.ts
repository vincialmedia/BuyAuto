/**
 * Brand, model and title as Step 1 saves them («Weiter»). Shared by the step's
 * submit and its draft snapshot, so a draft saved while Step 1 is open holds
 * the same title as a submitted one: a restored draft can reopen past Step 1
 * and be published without passing «Weiter» again.
 *
 * Free of React and network imports so scripts/test-wizard-resume.ts can run it.
 */
import { composeListingTitle, sanitizeTitleSuffix } from "@/lib/buyauto/listingContract";
import type { ListingData } from "@/lib/buyauto/types";

/**
 * Join model + variant for the title without repeating shared tokens.
 * Model "AMG G 63" + variant "G 63 4MATIC" reads "AMG G 63 4MATIC",
 * not "AMG G 63 G 63 4MATIC": the longest model-suffix that equals a
 * variant-prefix is dropped from the variant.
 */
export function joinModelAndVariant(modelName: string, variantName: string): string {
  const modelTokens = modelName.split(/\s+/).filter(Boolean);
  const variantTokens = variantName.split(/\s+/).filter(Boolean);

  let overlap = 0;
  const max = Math.min(modelTokens.length, variantTokens.length);
  for (let n = max; n > 0; n--) {
    const suffix = modelTokens.slice(-n).join(" ").toLowerCase();
    const prefix = variantTokens.slice(0, n).join(" ").toLowerCase();
    if (suffix === prefix) {
      overlap = n;
      break;
    }
  }

  const rest = variantTokens.slice(overlap).join(" ");
  return [modelName, rest].filter(Boolean).join(" ").trim();
}

type CatalogOption = { id: string; name: string };

export type VehicleTitleFields = {
  makeName: string;
  modelName: string;
  /** Sanitized; "" when there is none. */
  titleSuffix: string;
  title: string;
};

export function vehicleStepTitleFields(params: {
  values: { make_id?: string | null; model_id?: string | null; variant_id?: string | null; title_suffix?: unknown };
  makes: ReadonlyArray<CatalogOption>;
  models: ReadonlyArray<CatalogOption>;
  variants: ReadonlyArray<CatalogOption>;
  data: Partial<ListingData>;
}): VehicleTitleFields {
  const { values, makes, models, variants } = params;
  const data = params.data as Record<string, unknown> | undefined;

  // Catalog lookups come up empty while the makes/models fetch is loading
  // or after it failed — fall back to the names already in wizard state
  // instead of committing "" and wiping brand/model from the draft.
  const makeName = makes.find((m) => m.id === values.make_id)?.name || ((data?.brand as string | undefined) ?? "");
  const modelName = models.find((m) => m.id === values.model_id)?.name || ((data?.model as string | undefined) ?? "");

  // The model picker deliberately holds the catalog FAMILY ("5 Series") so
  // search facets group correctly — the engine/version goes into the title.
  // A variant picked from the catalog wins ("320d"); otherwise the decoded
  // trim ("530i xDrive") is folded in, stripping a leading repeat of the
  // model name ("A4 40 TDI" under model "A4" → "40 TDI").
  const selectedVariantName = values.variant_id
    ? (variants.find((v) => v.id === values.variant_id)?.name ?? "")
    : "";
  // The decoded trim belongs to the model the decode mapped to. If the user
  // has since corrected make/model, that text describes a different car and
  // must not end up in this title. (Drafts from before provider_model_id
  // existed have null here and simply get the plain model title.)
  const decodedModelId = typeof data?.provider_model_id === "string" ? data.provider_model_id : null;
  const decodedTrimApplies = decodedModelId !== null && decodedModelId === values.model_id;
  const variantTextRaw = !decodedTrimApplies
    ? ""
    : typeof data?.variant_text === "string"
      ? data.variant_text.trim()
      : typeof data?.provider_trim === "string"
        ? data.provider_trim.trim()
        : "";
  const variantForTitle =
    selectedVariantName ||
    (variantTextRaw && modelName && variantTextRaw.toLowerCase() !== modelName.toLowerCase()
      ? variantTextRaw.toLowerCase().startsWith(modelName.toLowerCase())
        ? variantTextRaw.slice(modelName.length).trim()
        : variantTextRaw
      : "");

  const titleSuffix = sanitizeTitleSuffix(values.title_suffix);
  const baseTitle = [makeName, variantForTitle ? joinModelAndVariant(modelName, variantForTitle) : modelName]
    .filter(Boolean)
    .join(" ")
    .trim();
  // The data.title fallback is already composed — never append the suffix
  // onto it a second time.
  const title = baseTitle ? composeListingTitle(baseTitle, titleSuffix) : ((data?.title as string | undefined) ?? "");

  return { makeName, modelName, titleSuffix, title };
}
