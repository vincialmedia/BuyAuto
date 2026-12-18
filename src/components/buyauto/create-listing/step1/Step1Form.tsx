import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { useWizard } from "../ListingWizard";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";

import { supabase } from "@/integrations/supabase/client";
import { createOrUpdateListing, effectiveListingPayload, type ListingUpdatePayload } from "@/services/createListingService";
import { updateListingDraft } from "@/services/listingDraftService";
import { getMyGarage } from "@/services/garageService";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VehicleBasicsSection, type CanonicalOption, type VehicleStepFormValues } from "./VehicleBasicsSection";
import type { DealType, FinancingType, ListingData } from "@/lib/buyauto/types";
import { tgDecodeUrl, yearMinFor } from "@/lib/buyauto/listingContract";
import { vehicleStepDefaults, vehicleStepSchemaFor } from "./vehicleStepSchema";
import { vehicleStepTitleFields } from "./vehicleTitle";
import { rowAlignmentAfterSave } from "../listingRowPatch";
import { wizardSellerType } from "../wizardResume";

type VinDecodeResponse = {
  vin: string;
  make_id: string | null;
  model_id: string | null;
  variant_id: string | null;

  variant_text?: string | null;
  catalog_confidence?: "high" | "medium" | "low" | null;
  catalog_needs_review?: boolean | null;

  year?: number | null;
  fuel?: string | null;
  transmission?: string | null;
  drivetrain?: string | null;
  power_hp?: number | null;
  body_type?: string | null;
  first_registration?: string | null;

  provider_make?: string | null;
  provider_model?: string | null;
  provider_trim?: string | null;

  cached?: boolean;
};

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url, { method: "GET" });
  if (!resp.ok) throw new Error(`Request failed: ${resp.status}`);
  return (await resp.json()) as T;
}

function isEmptyValue(v: unknown): boolean {
  if (v == null) return true;
  if (typeof v === "string") return v.trim().length === 0;
  return false;
}

/** A Typenschein-Nr. as the lookup sends it: upper case, no spaces, dots or dashes. */
function normalizeTgNr(value: string): string {
  return value.trim().toUpperCase().replace(/[\s.\-]/g, "");
}

export function Step1Form() {
  const router = useRouter();
  const { toast } = useToast();
  const { user, profile, profileLoading } = useAuth();
  const isGarage = profile?.role === "garage";
  const isEditingExistingListing = typeof router.query.edit === "string" && router.query.edit.length > 0;

  const { data, updateData, nextStep, draftId, persistDraft, registerDraftSnapshotter, registerStepBusy } = useWizard();

  // Baujahr from 1900 for a garage listing, from 1990 for every other seller
  // (listings_year_check); the wizard's resume check applies the same rule.
  const sellerType = wizardSellerType(data, { isGarage, isEditingExistingListing });

  const dealTypeFromWizard: DealType | null =
    (data as any)?.deal_type === "lease_takeover"
      ? "lease_takeover"
      : (data as any)?.deal_type === "direct_purchase"
        ? "direct_purchase"
        : null;

  // New listings are always a Direktkauf (the Übernahme is a Step-2 option);
  // lease_takeover only ever arrives here from an existing legacy listing.
  const effectiveDealType: DealType = dealTypeFromWizard ?? "direct_purchase";

  const [isSubmitting, setIsSubmitting] = useState(false);
  const didPrefillLocationRef = useRef(false);

  // Typenschein (Fahrzeugausweis Feld 24) — the quick-fill path, backed by the
  // free ASTRA-TARGA lookup (/api/vehicles/decode-tg).
  const [tgInput, setTgInput] = useState<string>(typeof (data as any)?.tg_nr === "string" ? (data as any).tg_nr : "");
  const [tgLoading, setTgLoading] = useState(false);
  // A Typenschein-Nr. typed but not looked up yet, or a lookup still running,
  // is work the draft snapshot doesn't hold: the wizard must not remount it away.
  // Both sides normalized, so a number saved in another spelling isn't work.
  const savedTgNr = typeof (data as any)?.tg_nr === "string" ? normalizeTgNr((data as any).tg_nr) : "";
  useEffect(() => {
    registerStepBusy(() => tgLoading || normalizeTgNr(tgInput) !== savedTgNr);
    return () => registerStepBusy(() => false);
  }, [registerStepBusy, savedTgNr, tgInput, tgLoading]);
  const [tgStatus, setTgStatus] = useState<"idle" | "success" | "error">("idle");
  const [tgError, setTgError] = useState<string | null>(null);

  const [makes, setMakes] = useState<CanonicalOption[]>([]);
  const [models, setModels] = useState<CanonicalOption[]>([]);
  const [variants, setVariants] = useState<CanonicalOption[]>([]);

  const [loadingMakes, setLoadingMakes] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [loadingVariants, setLoadingVariants] = useState(false);

  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  const [pendingVariantId, setPendingVariantId] = useState<string | null>(null);

  const form = useForm<VehicleStepFormValues>({
    resolver: zodResolver(vehicleStepSchemaFor(sellerType)),
    // Shared with the wizard's resume check (vehicleStepSchema.ts).
    defaultValues: vehicleStepDefaults(data),
    mode: "onBlur",
  });

  const initialValuesRef = useRef<VehicleStepFormValues | null>(null);
  if (!initialValuesRef.current) {
    initialValuesRef.current = form.getValues();
  }

  const {
    register,
    handleSubmit,
    formState: { errors, dirtyFields },
    setValue,
    watch,
    trigger,
    getValues,
    setError,
  } = form;

  const selectedMakeId = watch("make_id");
  const selectedModelId = watch("model_id");

  const selectedMake = useMemo(() => makes.find((m) => m.id === selectedMakeId) ?? null, [makes, selectedMakeId]);
  const selectedModel = useMemo(() => models.find((m) => m.id === selectedModelId) ?? null, [models, selectedModelId]);

  const fieldsDisabled = false;

  useEffect(() => {
    const loadMakes = async () => {
      try {
        setLoadingMakes(true);
        const res = await fetchJson<any>("/api/vehicles/makes");
        setMakes(Array.isArray(res) ? res : (res?.makes ?? []));
      } catch {
        toast({
          title: "Fehler",
          description: "Fehler beim Laden der Fahrzeugmarken.",
          variant: "destructive",
        });
      } finally {
        setLoadingMakes(false);
      }
    };
    void loadMakes();
  }, [toast]);

  useEffect(() => {
    // The cancelled flag drops out-of-order responses: without it, a slow
    // response for the previous make could land after the current one and
    // leave the wrong option list selectable.
    let cancelled = false;

    const loadModels = async () => {
      if (!selectedMakeId) {
        setModels([]);
        return;
      }

      try {
        setLoadingModels(true);
        const res = await fetchJson<any>(`/api/vehicles/models?make_id=${encodeURIComponent(selectedMakeId)}`);
        if (cancelled) return;
        setModels(Array.isArray(res) ? res : (res?.models ?? []));
      } catch {
        if (cancelled) return;
        toast({
          title: "Fehler",
          description: "Fehler beim Laden der Fahrzeugmodelle.",
          variant: "destructive",
        });
      } finally {
        if (!cancelled) setLoadingModels(false);
      }
    };

    void loadModels();
    return () => {
      cancelled = true;
    };
  }, [selectedMakeId, toast]);

  useEffect(() => {
    let cancelled = false;

    const loadVariants = async () => {
      if (!selectedModelId) {
        setVariants([]);
        return;
      }

      try {
        setLoadingVariants(true);
        const res = await fetchJson<any>(`/api/vehicles/variants?model_id=${encodeURIComponent(selectedModelId)}`);
        if (cancelled) return;
        setVariants(Array.isArray(res) ? res : (res?.variants ?? []));
      } catch {
        if (cancelled) return;
        // Variant is optional — a failed load must not block the form, so no toast.
        setVariants([]);
      } finally {
        if (!cancelled) setLoadingVariants(false);
      }
    };

    void loadVariants();
    return () => {
      cancelled = true;
    };
  }, [selectedModelId]);

  useEffect(() => {
    if (!pendingModelId) return;
    if (!selectedMakeId) return;

    const exists = models.some((m) => m.id === pendingModelId);
    if (!exists) return;

    if (!shouldAutofill("model_id")) {
      setPendingModelId(null);
      return;
    }

    // Applying a different model invalidates the selected variant, exactly like
    // the manual model picker does — otherwise a variant_id from the previous
    // model would silently survive and be saved with the new car.
    if (pendingModelId !== getValues("model_id")) {
      applyDecodedValue("variant_id", "", { shouldValidate: false });
    }
    applyDecodedValue("model_id", pendingModelId, { shouldValidate: true });
    setPendingModelId(null);
  }, [models, pendingModelId, selectedMakeId, setValue]);

  useEffect(() => {
    if (!pendingVariantId) return;
    if (!selectedModelId) return;

    const exists = variants.some((v) => v.id === pendingVariantId);
    if (!exists) return;

    if (!shouldAutofill("variant_id")) {
      setPendingVariantId(null);
      return;
    }

    applyDecodedValue("variant_id", pendingVariantId, { shouldValidate: false });
    setPendingVariantId(null);
  }, [variants, pendingVariantId, selectedModelId, setValue]);

  const shouldAutofill = (field: keyof VehicleStepFormValues): boolean => {
    const dirty = (dirtyFields as any)?.[field] === true;
    if (dirty) return false;

    const current = getValues(field);
    const initial = initialValuesRef.current ? (initialValuesRef.current as any)[field] : undefined;

    if (field === "km" || field === "power_hp") {
      const c = typeof current === "number" ? current : Number(current);
      const i = typeof initial === "number" ? initial : Number(initial);
      const isCurrentEmpty = !Number.isFinite(c) || c === 0 || c === null;
      if (isCurrentEmpty) return true;
      return Number.isFinite(i) && c === i;
    }

    if (field === "year") {
      const c = typeof current === "number" ? current : Number(current);
      const i = typeof initial === "number" ? initial : Number(initial);
      if (!Number.isFinite(c)) return true;
      return Number.isFinite(i) && c === i;
    }

    if (isEmptyValue(current)) return true;
    return current === initial;
  };

  // Values applied from a VIN decode become the new autofill baseline: they are
  // machine input, not user input, so a later decode of a different VIN may
  // overwrite them — while anything the user typed stays protected by the
  // dirty/baseline checks in shouldAutofill.
  const applyDecodedValue = (
    field: keyof VehicleStepFormValues,
    value: any,
    options?: { shouldValidate?: boolean; shouldDirty?: boolean; shouldTouch?: boolean }
  ) => {
    setValue(field, value, options);
    if (initialValuesRef.current) {
      (initialValuesRef.current as any)[field] = value;
    }
  };

  const applyVinAutofill = (payload: VinDecodeResponse, vin: string) => {
    // Empty vin = the payload came from a Typenschein decode, which has no VIN
    // to write — never clear a VIN the user already entered.
    if (vin && shouldAutofill("vin")) {
      setValue("vin", vin, { shouldValidate: true, shouldDirty: true });
      if (initialValuesRef.current) {
        (initialValuesRef.current as any).vin = vin;
      }
    }

    if (payload.make_id && shouldAutofill("make_id")) {
      if (payload.make_id !== getValues("make_id")) {
        applyDecodedValue("make_id", payload.make_id, { shouldValidate: true });
        applyDecodedValue("model_id", "", { shouldValidate: false });
        // A make change invalidates the selected variant exactly like the
        // manual picker does — a variant_id from another model must never
        // silently survive into the saved listing.
        applyDecodedValue("variant_id", "", { shouldValidate: false });
      }
      setPendingModelId(payload.model_id ?? null);
    } else {
      if (payload.model_id && shouldAutofill("model_id")) setPendingModelId(payload.model_id);
    }

    // Variant lands the same way the model does: staged until its option list has
    // loaded for the (possibly just-changed) model, then applied if still untouched.
    if (payload.variant_id) setPendingVariantId(payload.variant_id);

    if (typeof payload.year === "number" && Number.isFinite(payload.year) && shouldAutofill("year")) {
      applyDecodedValue("year", payload.year, { shouldValidate: true });
    }

    if (typeof payload.power_hp === "number" && Number.isFinite(payload.power_hp) && shouldAutofill("power_hp")) {
      applyDecodedValue("power_hp", Math.round(payload.power_hp), { shouldValidate: true });
    }

    if (payload.fuel && shouldAutofill("fuel")) {
      applyDecodedValue("fuel", payload.fuel, { shouldValidate: true });
    }

    if (payload.transmission && shouldAutofill("gearbox")) {
      applyDecodedValue("gearbox", payload.transmission, { shouldValidate: true });
    }

    if (payload.body_type && shouldAutofill("body")) {
      applyDecodedValue("body", payload.body_type, { shouldValidate: true });
    }

    if (payload.drivetrain && shouldAutofill("drivetrain")) {
      applyDecodedValue("drivetrain", payload.drivetrain, { shouldValidate: true });
    }

    if (payload.first_registration && shouldAutofill("first_registration")) {
      applyDecodedValue("first_registration", payload.first_registration, { shouldValidate: true });
    }
  };

  const onDecodeTg = async () => {
    const tg = normalizeTgNr(tgInput);
    setTgInput(tg);
    setTgError(null);

    if (!/^[A-Z0-9]{6}$/.test(tg)) {
      setTgStatus("error");
      const msg = "Die Typenschein-Nr. hat 6 Zeichen, z.B. 1TD812 (Fahrzeugausweis Feld 24).";
      setTgError(msg);
      toast({ title: "Ungültige Typenschein-Nr.", description: msg, variant: "destructive" });
      return;
    }

    setTgLoading(true);
    setTgStatus("idle");
    try {
      const resp = await fetch(tgDecodeUrl(tg));
      const json = (await resp.json().catch(() => ({}))) as {
        make_id?: string | null;
        model_id?: string | null;
        variant_id?: string | null;
        variant_text?: string | null;
        provider_make?: string | null;
        provider_model?: string | null;
        fuel?: string | null;
        transmission?: string | null;
        power_hp?: number | null;
        body_type?: string | null;
        error?: string;
        message?: string;
      };

      if (!resp.ok) {
        const msg = json?.message || "Typenschein konnte nicht abgefragt werden.";
        setTgStatus("error");
        setTgError(msg);
        toast({ title: "Typenschein nicht gefunden", description: msg, variant: "destructive" });
        return;
      }

      updateData({
        tg_nr: tg,
        provider_make: json.provider_make ?? null,
        provider_model: json.provider_model ?? null,
        provider_trim: json.variant_text ?? null,
        provider_model_id: json.model_id ?? null,
        variant_text: json.variant_text ?? null,
        catalog_confidence: null,
        catalog_needs_review: null,
      } as any);

      // Reuse the VIN autofill path with a TG-shaped payload — the Typenschein
      // carries no VIN, year or first registration, so those stay untouched.
      applyVinAutofill(
        {
          vin: "",
          make_id: json.make_id ?? null,
          model_id: json.model_id ?? null,
          variant_id: json.variant_id ?? null,
          variant_text: json.variant_text ?? null,
          fuel: json.fuel ?? null,
          transmission: json.transmission ?? null,
          power_hp: json.power_hp ?? null,
          body_type: json.body_type ?? null,
          provider_make: json.provider_make ?? null,
          provider_model: json.provider_model ?? null,
          provider_trim: json.variant_text ?? null,
        },
        ""
      );

      setTgStatus("success");
      toast({
        title: "Typenschein-Daten geladen",
        description: [json.provider_make, json.provider_model].filter(Boolean).join(" ") || tg,
      });

      if (!json.make_id || !json.model_id) {
        toast({
          title: "Bitte prüfen",
          description: "Marke/Modell konnten nicht eindeutig zugeordnet werden. Bitte wähle sie manuell aus.",
          variant: "destructive",
        });
      }
    } catch {
      setTgStatus("error");
      setTgError("Typenschein-Daten konnten nicht geladen werden.");
      toast({
        title: "Abfrage fehlgeschlagen",
        description: "Typenschein-Daten konnten nicht geladen werden. Bitte versuche es erneut.",
        variant: "destructive",
      });
    } finally {
      setTgLoading(false);
    }
  };

  // A listing started from the Eintauschwert-Rechner with a Typenschein
  // decodes it once, on first mount, to fill fuel, gearbox, body and power
  // (the Rechner only hands over make, model, year and km). The flag lives in
  // wizard data so going back to Step 1 doesn't decode again; the ref covers
  // React's dev-mode double effect.
  const tgAutoDecodedRef = useRef(false);
  useEffect(() => {
    if (tgAutoDecodedRef.current || !data.tg_autodecode_pending) return;
    tgAutoDecodedRef.current = true;
    updateData({ tg_autodecode_pending: false });
    if (/^[A-Z0-9]{6}$/.test(tgInput)) void onDecodeTg();
    // Mount-only: onDecodeTg reads the seeded tgInput of this first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  useEffect(() => {
    registerDraftSnapshotter(() => {
      const values = getValues();

      // As «Weiter» saves them (decoded trim and all): a draft saved while this
      // step is open can reopen past it and be published from there.
      const { makeName, modelName, titleSuffix, title } = vehicleStepTitleFields({
        values,
        makes,
        models,
        variants,
        data,
      });
      // A picked variant missing from the list (still loading, failed, retired)
      // can't be named: the title from the last «Weiter» stays.
      const variantUnnamed = Boolean(values.variant_id) && !variants.some((v) => v.id === values.variant_id);

      return {
        ...values,
        provider_make: (data as any)?.provider_make ?? null,
        provider_model: (data as any)?.provider_model ?? null,
        provider_trim: (data as any)?.provider_trim ?? null,
        provider_model_id: (data as any)?.provider_model_id ?? null,
        variant_text: (data as any)?.variant_text ?? null,
        catalog_confidence: (data as any)?.catalog_confidence ?? null,
        catalog_needs_review: (data as any)?.catalog_needs_review ?? null,
        brand: makeName,
        model: modelName,
        ...(variantUnnamed ? {} : { title }),
        title_suffix: titleSuffix || null,
      } as any;
    });

    return () => {
      registerDraftSnapshotter(() => ({}));
    };
  }, [data, getValues, makes, models, variants, registerDraftSnapshotter]);

  useEffect(() => {
    const values = getValues();
    updateData(values as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user) return;
    if (!isGarage) return;
    if (profileLoading) return;
    if (isEditingExistingListing) return;
    if (didPrefillLocationRef.current) return;

    const currentFormLocation = String(getValues("location") ?? "").trim();
    const wizardLocation = typeof (data as any)?.location === "string" ? String((data as any).location).trim() : "";

    if (currentFormLocation.length > 0 || wizardLocation.length > 0) {
      didPrefillLocationRef.current = true;
      return;
    }

    const run = async () => {
      try {
        const garage = await getMyGarage();
        const city = typeof garage?.city === "string" ? garage.city.trim() : "";

        if (!city) {
          didPrefillLocationRef.current = true;
          return;
        }

        setValue("location", city, { shouldValidate: true, shouldDirty: false });
        updateData({ location: city } as any);
        didPrefillLocationRef.current = true;
      } catch {
        didPrefillLocationRef.current = true;
      }
    };

    void run();
  }, [data, getValues, isEditingExistingListing, isGarage, profileLoading, setValue, updateData, user]);

  const onSubmit = async (values: VehicleStepFormValues) => {
    // Deferred login: guests fill the whole wizard and sign in at Step 5
    // (GuestAuthGate). Guests therefore pass through here — they just skip
    // every server write below; the wizard mirrors their state to localStorage.
    if (user && profileLoading) return;
    const isGarageDraftFlow = Boolean(user && isGarage && !isEditingExistingListing);

    const nextDealType: DealType = effectiveDealType;
    // A changed deal type starts without a contract end date: a date picked for a
    // Direktkauf's takeover offer must not reappear next to other months in Step 2.
    const contractEndDatePatch = nextDealType !== (data as any).deal_type ? { contract_end_date: null } : {};
    const normalizedLocation = String(values.location ?? "").trim();
    if (nextDealType !== "lease_takeover" && normalizedLocation.length === 0) {
      setError("location", { type: "manual", message: "Standort ist erforderlich" });
      toast({
        title: "Standort fehlt",
        description: "Bitte gib den Standort an, um fortzufahren.",
        variant: "destructive",
      });
      return;
    }

    const normalizedVin = (values.vin ?? "").trim().toUpperCase();
    const savedTgNr =
      typeof (data as any)?.tg_nr === "string" && /^[A-Z0-9]{6}$/.test((data as any).tg_nr)
        ? ((data as any).tg_nr as string)
        : null;
    if (normalizedVin.length > 0 && !/^[A-Z0-9]{17}$/.test(normalizedVin)) {
      toast({
        title: "Ungültige VIN",
        description: "Bitte gib eine gültige VIN ein (17 Zeichen) oder lasse das Feld leer.",
        variant: "destructive",
      });
      return;
    }

    if (!values.make_id || !values.model_id) {
      toast({
        title: "Fahrzeugdaten fehlen",
        description: "Bitte wähle mindestens Marke und Modell aus (oder lade sie per Typenschein-Nr.).",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      // Brand, model and title (catalog names with fallbacks, the decoded trim,
      // the sanitized suffix); the draft snapshot above uses the same helper.
      const {
        makeName,
        modelName,
        titleSuffix,
        title: generatedTitle,
      } = vehicleStepTitleFields({ values, makes, models, variants, data });
      const isNewListing = !(data as any).id;

      const nextFinancingType: FinancingType | null = nextDealType === "lease_takeover" ? null : ((data as any).financing_type ?? "cash");

      // What «Weiter» puts into the wizard data; the draft written after a save
      // to the row below gets the same, not the row's field names.
      const stepPatch = {
        id: isGarageDraftFlow ? undefined : (data as any).id,
        ...values,
        vin: normalizedVin.length > 0 ? normalizedVin : null,
        tg_nr: savedTgNr,
        // Submitting Step 1 makes a Rechner-seeded draft the seller's own work.
        rechner_seed_pristine: false,

        deal_type: nextDealType,
        financing_type: nextFinancingType,
        leasing_offer: nextDealType === "lease_takeover" ? null : (data as any).leasing_offer,
        ...contractEndDatePatch,

        make_id: values.make_id,
        model_id: values.model_id,
        variant_id: values.variant_id ? values.variant_id : null,

        brand: makeName,
        model: modelName,
        title: generatedTitle,
        title_suffix: titleSuffix || null,

        year: Number(values.year),
        km: Number(values.km),
        fuel: values.fuel,
        gearbox: values.gearbox,
        body: values.body,
        location: values.location,
        canton_code: values.canton_code,
        power_hp: typeof values.power_hp === "number" && Number.isFinite(values.power_hp) ? Number(values.power_hp) : null,
        drivetrain: values.drivetrain,
        first_registration: values.first_registration ?? null,
        description: values.description || "",
      };
      updateData(stepPatch as any);

      if (!user) {
        // Guest: wizard state is updated above and mirrored to localStorage by
        // the wizard itself; drafts/listings are created after sign-in at Step 5.
        nextStep();
        return;
      }

      if (isGarageDraftFlow) {
        const nextDraftData: Partial<ListingData> = {
          ...(data as any),
          vin: normalizedVin.length > 0 ? normalizedVin : null,
          tg_nr: savedTgNr,

          deal_type: nextDealType,
          financing_type: nextFinancingType,
          leasing_offer: nextDealType === "lease_takeover" ? null : (data as any).leasing_offer,
          ...contractEndDatePatch,

          make_id: values.make_id as any,
          model_id: values.model_id as any,
          variant_id: values.variant_id ? (values.variant_id as any) : null,

          brand: makeName as any,
          model: modelName as any,

          year: Number(values.year) as any,
          km: Number(values.km) as any,
          fuel: values.fuel as any,
          gearbox: values.gearbox as any,
          body: values.body as any,
          location: values.location as any,
          canton_code: values.canton_code as any,
          title: generatedTitle as any,
          title_suffix: (titleSuffix || null) as any,

          power_hp: typeof values.power_hp === "number" && Number.isFinite(values.power_hp) ? Math.round(Number(values.power_hp)) : null,
          drivetrain: values.drivetrain as any,
          first_registration: values.first_registration ?? null,

          description: values.description || "",
        };

        (nextDraftData as any).id = undefined;

        try {
          await persistDraft(nextDraftData);
        } catch {
          // Best-effort only
        }

        toast({
          title: "Gespeichert",
          description: "Fahrzeugdaten wurden gespeichert.",
        });

        nextStep();
        return;
      }

      if (isNewListing) {
        const nextDraftData: Partial<ListingData> = {
          ...(data as any),
          vin: normalizedVin.length > 0 ? normalizedVin : null,
          tg_nr: savedTgNr,

          deal_type: nextDealType,
          financing_type: nextFinancingType,
          leasing_offer: nextDealType === "lease_takeover" ? null : (data as any).leasing_offer,
          ...contractEndDatePatch,

          make_id: values.make_id as any,
          model_id: values.model_id as any,
          variant_id: values.variant_id ? (values.variant_id as any) : null,

          brand: makeName as any,
          model: modelName as any,

          year: Number(values.year) as any,
          km: Number(values.km) as any,
          fuel: values.fuel as any,
          gearbox: values.gearbox as any,
          body: values.body as any,
          location: values.location as any,
          canton_code: values.canton_code as any,
          title: generatedTitle as any,
          title_suffix: (titleSuffix || null) as any,

          power_hp: typeof values.power_hp === "number" && Number.isFinite(values.power_hp) ? Math.round(Number(values.power_hp)) : null,
          drivetrain: values.drivetrain as any,
          first_registration: values.first_registration ?? null,

          description: values.description || "",
        };

        try {
          await persistDraft(nextDraftData);
        } catch {
          // Best-effort only
        }

        toast({
          title: "Gespeichert",
          description: "Fahrzeugdaten wurden gespeichert.",
        });

        nextStep();
        return;
      }

      // Step 2 owns a Direktkauf's financing. A Step 1 edit that keeps the
      // Direktkauf leaves it as saved, so an offer the save path would refuse
      // (e.g. a half-typed leasing offer in the wizard) can't block it here.
      const keepsDirectPurchase = nextDealType === "direct_purchase" && (data as any).deal_type === "direct_purchase";
      const payload: ListingUpdatePayload = {
        id: (data as any).id ?? undefined,
        deal_type: nextDealType,
        ...(keepsDirectPurchase
          ? {}
          : {
              financing_type: nextFinancingType,
              leasing_offer: nextDealType === "lease_takeover" ? null : ((data as any).leasing_offer ?? null),
            }),

        vin: normalizedVin.length > 0 ? normalizedVin : null,
        tg_nr: savedTgNr,
        make_id: values.make_id as any,
        model_id: values.model_id as any,
        variant_id: values.variant_id ? (values.variant_id as any) : null,

        brand: makeName,
        model: modelName,
        year: Number(values.year),
        mileage_km: Number(values.km),
        fuel: values.fuel,
        gearbox: values.gearbox,
        body: values.body,
        location: values.location,
        canton_code: values.canton_code,
        power_hp: typeof values.power_hp === "number" && Number.isFinite(values.power_hp) ? Math.round(Number(values.power_hp)) : null,
        drivetrain: values.drivetrain,
        first_registration: values.first_registration ?? null,
        description: values.description || undefined,
        title: generatedTitle,
      };

      const result = await createOrUpdateListing(payload, user);
      // The row as saved now: a draft restored later keeps newer work only
      // while the row is still this version.
      const rowVersion = result
        ? rowAlignmentAfterSave({ known: data, saved: result, payload: effectiveListingPayload(payload) })
        : {};

      updateData({
        ...payload,
        id: result.id,
        vin: normalizedVin.length > 0 ? normalizedVin : null,
        tg_nr: savedTgNr,
        ...rowVersion,
      } as any);

      toast({
        title: "Gespeichert",
        description: "Fahrzeugdaten wurden gespeichert.",
      });

      if (draftId) {
        try {
          await updateListingDraft({
            user,
            draftId,
            data: { ...(data as any), ...stepPatch, id: result.id, ...rowVersion },
          });
        } catch {
          setIsSubmitting(false);
          return;
        }
      }

      nextStep();
    } catch (error) {
      console.error("Error submitting step 1:", error);
      toast({
        title: "Fehler",
        description: "Bitte versuche es erneut.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const onBack = () => {
    router.back();
  };

  // When "Weiter" is clicked but required fields are missing, react-hook-form
  // silently blocks and only paints per-field errors — which are easy to miss
  // (the Weiter button enables on make+model alone, and errors sit below the
  // fold). Surface a clear toast naming exactly what's still needed.
  const onInvalid = (formErrors: typeof errors) => {
    const FIELD_LABELS: Record<string, string> = {
      make_id: "Marke",
      model_id: "Modell",
      year: "Baujahr",
      km: "Kilometerstand",
      fuel: "Treibstoff",
      gearbox: "Getriebe",
      body: "Karosserie",
      power_hp: "Leistung (PS)",
      drivetrain: "Antrieb",
      location: "Standort",
      canton_code: "Kanton (Standort aus der Liste wählen)",
      vin: "VIN",
    };

    const missing = Array.from(
      new Set(
        Object.keys(formErrors)
          .map((key) => FIELD_LABELS[key])
          .filter((label): label is string => Boolean(label))
      )
    );

    toast({
      title: "Bitte noch ausfüllen",
      description:
        missing.length > 0
          ? `Es fehlt noch: ${missing.join(", ")}.`
          : "Bitte fülle alle rot markierten Pflichtfelder aus, um fortzufahren.",
      variant: "destructive",
    });
  };

  if (profileLoading) {
    return <div className="text-sm text-neutral-600">Lade Profil...</div>;
  }

  const canProceed = Boolean(watch("make_id")) && Boolean(watch("model_id"));
  const locationRequired = effectiveDealType !== "lease_takeover";

  return (
    <div className="space-y-8">
      <div className="text-center">
        <h2 className="text-2xl font-light text-neutral-900 mb-2 tracking-tight">Fahrzeugdaten</h2>
        <p className="text-neutral-600 font-light leading-relaxed">
          Gib die Typenschein-Nr. aus Feld 24 deines Fahrzeugausweises ein – wir füllen so viele
          Felder wie möglich automatisch aus. Nicht zur Hand? Erfasse die Daten einfach manuell.
        </p>
      </div>

      <div className="rounded-3xl border border-primary/25 bg-gradient-to-r from-primary/10 to-primary/5 p-4 md:p-6 shadow-sm space-y-3">
        <div className="space-y-2">
          <div className="text-sm font-medium text-neutral-900">
            Typenschein-Nr. (Fahrzeugausweis Feld 24)
          </div>

          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto] md:items-stretch">
              <Input
                value={tgInput}
                onChange={(e) => setTgInput(e.target.value.toUpperCase())}
                placeholder="z.B. 1TD812 (6 Zeichen)"
                className="uppercase bg-white border border-primary/30 hover:border-primary/50 focus:border-primary transition-colors shadow-sm h-12 text-base rounded-2xl w-full"
                autoComplete="off"
                inputMode="text"
                maxLength={10}
              />

              <Button
                type="button"
                onClick={onDecodeTg}
                disabled={tgLoading}
                className="rounded-2xl h-12 px-6 w-full md:w-auto whitespace-nowrap"
              >
                {tgLoading ? "Lade..." : "Daten laden"}
              </Button>
            </div>

            <div className="text-xs text-neutral-700/80 font-light">
              Die 6-stellige Nummer aus Feld 24 des Fahrzeugausweises – erkennt Marke, Modell,
              Karosserie, Treibstoff und Leistung aus der offiziellen ASTRA-Typengenehmigung.
              Steht dort «IVI» oder «X» (Direktimport), erfasse die Daten unten manuell.
            </div>
            {tgStatus === "success" ? (
              <div className="text-xs text-emerald-700 font-light">
                Typenschein erkannt – Felder wurden automatisch vorausgefüllt.
              </div>
            ) : null}
            {tgError ? <div className="text-sm text-red-600">{tgError}</div> : null}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-10">
        <VehicleBasicsSection
          register={register}
          setValue={setValue}
          trigger={trigger}
          watch={watch}
          errors={errors}
          makes={makes}
          models={models}
          variants={variants}
          loadingMakes={loadingMakes}
          loadingModels={loadingModels}
          loadingVariants={loadingVariants}
          disableAllFields={fieldsDisabled}
          locationRequired={locationRequired}
          yearMin={yearMinFor(sellerType)}
        />

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between pt-2">
          <Button type="button" variant="outline" onClick={onBack} className="rounded-2xl w-full sm:w-auto">
            Zurück
          </Button>
          <Button type="submit" className="rounded-2xl w-full sm:w-auto" disabled={isSubmitting || !canProceed}>
            {isSubmitting ? "Speichern..." : "Weiter zu Finanzierungsdetails"}
          </Button>
        </div>

        {!canProceed ? (
          <div className="text-sm text-neutral-600">
            Bitte wähle mindestens Marke und Modell aus, bevor du weitergehst.
          </div>
        ) : null}
      </form>
    </div>
  );
}
