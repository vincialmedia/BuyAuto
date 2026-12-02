import type { Kaufart } from "./kaufart";

export type DealType = "lease_takeover" | "direct_purchase";
export type FinancingType = "cash" | "leasing";

export interface LeaseTakeoverOffer {
  enabled: boolean;
  price_per_month_chf: number;
  remaining_months: number;
  deposit_chf: number;
  remaining_km?: number;
  pickup_canton_code: string;
}

/**
 * Garage leasing offer (financing_type 'leasing'), or the carrier of a
 * Leasingübernahme offer on a Direktkauf (enabled false, rate and terms 0).
 * An enabled offer holds the lessor's Rechnungsbeispiel as the garage copied it
 * from the lessor's offer; what it needs before BuyAuto shows a rate:
 * leasingExample.ts.
 */
export interface LeasingOffer {
  enabled: boolean;
  /** Effektiver Jahreszins in percent, from the lessor's offer. */
  interest_rate_pct: number;
  /** Derived: Anzahlung (1. grosse Rate minus Leasingrate) in percent of the price, for older readers. */
  down_payment_pct: number;
  /** Derived: the example has no 1. grosse Rate. */
  no_down_payment: boolean;
  /** The example's term; min and max are equal (the database check needs both). */
  min_term_months: number;
  max_term_months: number;
  /** The example's km per year, as a one-entry list. */
  km_options?: number[];
  /** Firma der Leasinggesellschaft. */
  lessor_name?: string;
  /** Barzahlungspreis the example is for; no rate is shown once the listing's price differs. */
  example_price_chf?: number;
  /** 1. grosse Rate; 0 when the offer has none. */
  example_first_rate_chf?: number;
  example_monthly_rate_chf?: number;
  example_residual_chf?: number;
  /** Kaution; 0 when there is none. */
  example_deposit_chf?: number;
  vollkasko?: "required_not_included" | "not_included" | "included";
  /** From the first version of the offer form; no longer written or read. */
  residual_pct_adjustment_pp?: number;
  lease_takeover_offer?: LeaseTakeoverOffer;
}

export interface Listing {
  id: string;
  user_id?: string; // ✅ Made optional to fix build errors
  /** Stored seller choice. Display logic must use `kaufart` instead (lib/buyauto/kaufart). */
  deal_type?: DealType;
  /** Display type from resolveListingOffer(); set by every listing transform. */
  kaufart?: Kaufart;
  /** Leasingübernahme whose contract has run out (effective months reached 0). */
  contractEnded?: boolean;
  financing_type?: FinancingType | null;
  leasing_offer?: LeasingOffer | null;
  brand: string;
  model: string;
  /** Catalog variant name (listings_public.variant), when the listing has one. */
  variant?: string | null;
  title?: string;
  year: number;
  /** Monthly takeover rate (Leasingübernahme), else the stored column value. */
  pricePerMonthCHF: number;
  /** Effective remaining months (Leasingübernahme), counting down to contract_end_date. */
  remainingMonths: number;
  remaining_km?: number | null;
  location: string;
  mileageKm: number;
  fuel: "Benzin" | "Diesel" | "Hybrid" | "Elektro";
  gearbox: "Automatik" | "Manuell";
  body: "Limousine" | "Kombi" | "SUV" | "Cabrio" | "Coupe";
  premium: boolean;
  /** Effective Kaution for a Leasingübernahme (0 = keine). */
  depositCHF?: number | null;
  images: string[];
  imageUrl: string;
  description?: string; // ✅ Added description field
  purchasePriceCHF?: number | null;

  vin?: string | null;
  makeId?: string | null;
  modelId?: string | null;
  variantId?: string | null;
  powerHp?: number | null;
  drivetrain?: string | null;
  firstRegistration?: string | null;

  seller_type?: string | null;
  seller_name?: string | null;
  seller_avatar_url?: string | null;
  garage_id?: string | null;
  garage_name?: string | null;
  garage_logo_url?: string | null;

  view_count?: number;

  /** listings.created_at (ISO). Lets client-side merges keep newest-first. */
  created_at?: string | null;
}

export type PricePlanId = "free30" | "standard" | "extended" | "unlimited";

export interface PricePlan {
  id: PricePlanId;
  name: string;
  price: number;
  features: string[];
  duration_days: number;
  is_featured: boolean;
}

export interface ListingData {
  deal_type?: DealType;
  financing_type?: FinancingType | null;
  leasing_offer?: LeasingOffer | null;

  vin?: string | null;

  make_id?: string | null;
  model_id?: string | null;
  variant_id?: string | null;

  power_hp?: number | null;
  drivetrain?: string | null;
  first_registration?: string | null;

  brand?: string;
  model?: string;
  year?: number;
  mileage?: number;
  km?: number;
  fuel?: string;
  transmission?: string;
  gearbox?: string;
  power?: number;
  color?: string;
  body?: string;
  description?: string;
  
  price_per_month_chf?: number;
  purchase_price_chf?: number | null;
  remaining_months?: number;
  remaining_km?: number | null;
  deposit_chf?: number;
  contract_end_date?: string | null;
  location?: string;
  canton_code?: string;
  title?: string;
  /** Freitext hinter dem generierten Titel ("... | Frisch ab MFK"), max 50 Zeichen. */
  title_suffix?: string | null;
  /** Typengenehmigungs-Nr. (Fahrzeugausweis Feld 24), z.B. "1XZ901". */
  tg_nr?: string | null;

  seller_type?: "private" | "garage" | null;
  garage_id?: string | null;

  /** Attribution: the seller's answer to "Wie hast du uns gefunden?" (optional). */
  source?: string | null;
  /** Attribution: the tool that started this listing ('rechner' = Eintauschwert-Rechner CTA). */
  created_via?: "rechner" | null;
  /**
   * Wizard-only one-shot flag: a listing seeded from the Rechner with a
   * Typenschein decodes it once when Step 1 first mounts. Never persisted to
   * the listing row.
   */
  tg_autodecode_pending?: boolean;
  /**
   * Wizard-only: true from a Rechner seed until the seller submits Step 1. A
   * later Rechner link may replace a draft that is still just that seed.
   */
  rechner_seed_pristine?: boolean;
  /**
   * Wizard-only: the furthest step (1-5) the seller has reached. Kept with the
   * guest draft and in listing_drafts.data so a restored draft reopens there.
   * Never persisted to the listing row.
   */
  furthest_step?: number;
  /**
   * Wizard-only: the version of the listing row (listingRowVersion) the data
   * was last aligned with, by a restore or a save to the row. A restored draft
   * keeps its newer seller fields only while the row still has this version.
   * Never persisted to the listing row.
   */
  listing_row_version?: string;
  /** Wizard-only: per seller field, a fingerprint of the row's value at that version. */
  listing_row_fields?: Record<string, string>;

  donation_enabled?: boolean;
  donation_amount_chf?: number;
  
  price_plan?: PricePlanId;
  /**
   * Edit-mode anchor: the plan the listing was paid with, before any Step-3
   * change in this wizard session. Never persisted — Step 5 compares it with
   * price_plan to route between content-save and the paid plan-change flow.
   */
  original_price_plan?: PricePlanId | null;
  premium?: boolean;
  duration_days?: number;
  expires_at?: string;
  premium_until?: string;
  price_paid_chf?: number;
  payment_status?: 'unpaid' | 'requires_payment' | 'paid' | 'refunded' | 'canceled';
  stripe_payment_intent_id?: string;
  stripe_refund_id?: string;
  refunded_at?: string;
  plan_price?: number;
  plan?: string;
  price?: number;
  
  images?: string[];
  cover_image_index?: number;
  
  id?: string;
  user_id?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ListingFormData {
  brand: string;
  model: string;
  year: number | string;
  mileage_km: number | string;
  fuel: "Benzin" | "Diesel" | "Hybrid" | "Elektro";
  gearbox: "Automatik" | "Manuell";  
  body: "Limousine" | "Kombi" | "SUV" | "Cabrio" | "Coupe";
  description?: string; // ✅ Added description field
  
  price_per_month_chf: number | string;
  remaining_months: number | string;
  deposit_chf?: number | string | null;
  location: string;
  canton_code: string;
  title?: string;
  
  price_plan: PricePlanId;
  
  images: string[];
  cover_image_index: number;
}

export interface ListingDetail extends Listing {
  canton_code: string;
  cover_image_url?: string;
  image_urls: string[];
  status: "draft" | "pending" | "active" | "inactive" | "sold" | "published" | "rejected" | "expired" | "archived";
  created_at: string;
  expires_at: string | null;
  duration_days: number | null;
  price_plan: PricePlanId | null;
  premium_until: string | null;
  /** 'draft_expired' marks an archive produced by the stale-draft sweep. */
  archived_reason?: string | null;
  /** Hard-delete deadline for aged-out drafts; survives archived -> draft revives. */
  draft_delete_at?: string | null;
  cover_image_index?: number;
  /** What the seller actually paid (listings.price_paid_chf). */
  price_paid_chf?: number | null;
  description?: string; // ✅ Added description field
}

export interface Inquiry {
  listing_id: string;
  name: string;
  email: string;
  phone?: string;
  message: string;
}

export interface InquiryFormData {
  name: string;
  email: string;
  phone: string;
  message: string;
}

export interface SearchFilters {
  brand?: string;
  model?: string;
  yearFrom?: number;
  maxPricePerMonth?: number;
  remainingMonths?: string;
  body?: string;
  fuel?: string;
  gearbox?: string;
  maxMileage?: number;
  canton?: string;
  requiresDeposit?: boolean;
}

export type ListingStatus = "draft" | "pending" | "active" | "inactive" | "sold" | "published" | "rejected" | "expired" | "archived";
