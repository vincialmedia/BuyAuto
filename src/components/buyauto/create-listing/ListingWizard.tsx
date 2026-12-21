import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useRouter } from "next/router";
import type { ParsedUrlQuery } from "querystring";
import dynamic from "next/dynamic";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import ProgressBar from "./ProgressBar";
import Step1_VehicleData from "./Step1_VehicleData";
import Step2_LeasingDetails from "./Step2_LeasingDetails";
import type { ListingData } from "@/lib/buyauto/types";
import {
  changesSellerFields,
  listingRowVersion,
  restoredFromDraftAndRow,
  rowAlignment,
  toWizardPatchFromListing,
} from "./listingRowPatch";
import { useAuth } from "@/contexts/AuthContext";
import { checkOwnedListingExists, getListingByIdForOwner, type ListingUpdatePayload } from "@/services/createListingService";
import {
  createListingDraft,
  getListingDraftById,
  getMyListingDrafts,
  isKnownDraftVersion,
  rememberDraftVersion,
  updateListingDraft,
} from "@/services/listingDraftService";
import {
  clearGuestImages,
  loadGuestImages,
  removeGuestImage,
  saveGuestImages,
  type GuestImagePair,
} from "@/lib/buyauto/guestImageStore";
import { Check, ImageOff, Loader2, Save } from "lucide-react";
import { GARAGE_MAX_PHOTOS } from "@/lib/buyauto/garagePlans";
import { currentYearMax, isDrivetrainType, isGearboxType, yearMinFor, type SellerType } from "@/lib/buyauto/listingContract";
import { getEntryPage, toDealType, trackOncePerSession, track, type DealType as AnalyticsDealType } from "@/lib/analytics";
import { GUEST_LISTING_DRAFT_KEY } from "@/lib/buyauto/guestListingDraft";
import {
  computeResumeStep,
  createEmptyListingData,
  DERIVED_STEP_KEYS,
  hasAnyUserInput,
  hasUnsavedStepInput,
  resumeStepForRestore,
} from "./wizardResume";
import { draftListingId, editListingQuery, garageOpensListingFromRow, withoutEditQuery } from "./garageDraftRestore";

const StepLoading = () => (
  <div className="flex items-center justify-center py-12">
    <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
  </div>
);

// Steps 3-5 and the success screen only render after user interaction,
// so load them lazily to keep them out of the initial bundle.
const Step3_PlanSelection = dynamic(() => import("./Step3_PlanSelection"), {
  loading: StepLoading,
});
const Step4_Images = dynamic(() => import("./Step4_Images").then((mod) => mod.Step4_Images), {
  loading: StepLoading,
});
const Step5_PreviewAndPay = dynamic(() => import("./Step5_PreviewAndPay"), {
  loading: StepLoading,
});
const SuccessScreen = dynamic(() => import("./SuccessScreen"), {
  loading: StepLoading,
});

interface WizardContextType {
  data: ListingData;
  updateData: (updates: Partial<ListingData>) => void;
  currentStep: number;
  setCurrentStep: (step: number) => void;
  nextStep: () => void;
  prevStep: () => void;
  isComplete: boolean;
  setIsComplete: (complete: boolean) => void;
  getMaxPhotos: () => number;
  /** Guest images awaiting upload: File plus its blob preview URL (the URL is
   *  what sits in data.images until the post-sign-in upload swaps it out). */
  guestImageFiles: { url: string; file: File }[];
  setGuestImageFiles: (files: { url: string; file: File }[]) => void;
  draftId: string | null;
  setDraftId: (id: string | null) => void;
  /**
   * Create-or-update the wizard's server draft and return its id. Single-flight:
   * concurrent callers (autosave, guest-draft migration after sign-in, step
   * saves) share one insert instead of each creating their own row.
   */
  persistDraft: (data: Partial<ListingData>) => Promise<string>;
  registerDraftSnapshotter: (snapshotter: () => Partial<ListingData> | Promise<Partial<ListingData>>) => void;
  /** The open step reports unsaved work its draft snapshot doesn't hold. */
  registerStepBusy: (busy: () => boolean) => void;
  /** The furthest step the progress bar may jump to: reached before, every step before it complete. */
  furthestStep: number;
  /** Progress bar jump: back to any earlier step, forward up to furthestStep. */
  jumpToStep: (step: number) => void | Promise<void>;
  /**
   * A garage publish (Step 5) is running: set from the click until that publish
   * has ended. Kept here, not in Step 5, so a Step 5 mounted again meanwhile
   * cannot start a second one.
   */
  garagePublishRunningRef: MutableRefObject<boolean>;
  isPublishingGarage: boolean;
  setIsPublishingGarage: (publishing: boolean) => void;
}

const WizardContext = createContext<WizardContextType | undefined>(undefined);

export const useWizard = () => {
  const context = useContext(WizardContext);
  if (!context) {
    throw new Error("useWizard must be used within a WizardProvider");
  }
  return context;
};

// Guests (not logged in) can't write server-side drafts, so their in-progress
// listing is mirrored to localStorage and restored on return.
const GUEST_DRAFT_KEY = GUEST_LISTING_DRAFT_KEY;

// The guest payload also carries the row id its server draft will get. After an
// email-confirmation sign-up the original tab and the link's tab both migrate
// the same localStorage draft; with a shared id the second insert collides
// (23505) and adopts the first row instead of adding a duplicate.
const toGuestDraftKey = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const readGuestDraftKey = (): string | null => {
  try {
    const raw = window.localStorage.getItem(GUEST_DRAFT_KEY);
    return toGuestDraftKey(raw ? (JSON.parse(raw) as { draftKey?: unknown }).draftKey : null);
  } catch {
    return null;
  }
};

const newGuestDraftKey = (): string | null =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null;

// Reported as listing_step.step_name (stable ids, not the German UI labels).
const STEP_NAMES: Record<number, string> = {
  1: "vehicle",
  2: "offer",
  3: "plan",
  4: "photos",
  5: "preview_payment",
};

// The Eintauschwert-Rechner's «Gratis inserieren» link
// (/inserat-erstellen?src=rechner&…) carries the car the user just valued.
const RECHNER_SEED_PARAMS = [
  "src", "plan", "make_id", "model_id", "variant_id", "brand", "model", "year", "km", "tg", "price", "gearbox", "drivetrain",
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A linked listing row confirmed gone: its id and the version recorded for it.
const WITHOUT_ROW = { id: undefined, listing_row_version: undefined, listing_row_fields: undefined } as const;

/**
 * Wizard data for a listing started from the Rechner, or null for any other
 * entry. Query input is untrusted: anything malformed is dropped. The free
 * Standard plan and "no donation" are stored as the seller's choices, so the
 * promised «Gratis» holds (Step 3 otherwise preselects Verlängert and CHF 1).
 */
const readRechnerSeed = (query: ParsedUrlQuery, sellerType: SellerType): Partial<ListingData> | null => {
  const param = (key: string) => {
    const value = query[key];
    return typeof value === "string" ? value.trim() : "";
  };
  if (param("src") !== "rechner") return null;

  const seed: Partial<ListingData> & Record<string, unknown> = {
    created_via: "rechner",
    deal_type: "direct_purchase",
    financing_type: "cash",
    price_plan: "standard",
    plan_choice_v2: true,
    donation_enabled: false,
    donation_choice_v2: true,
    rechner_seed_pristine: true,
  };

  const makeId = param("make_id");
  const modelId = param("model_id");
  const variantId = param("variant_id");
  if (UUID_RE.test(makeId)) {
    seed.make_id = makeId;
    if (UUID_RE.test(modelId)) {
      seed.model_id = modelId;
      // A variant only means something under its model.
      if (UUID_RE.test(variantId)) seed.variant_id = variantId;
    }
  }
  const brand = param("brand").slice(0, 40);
  const model = param("model").slice(0, 60);
  if (brand) seed.brand = brand;
  if (model) seed.model = model;

  // The Rechner accepts 1980+, the listing form only the seller's floor onward (yearMinFor).
  const year = Number(param("year"));
  if (Number.isInteger(year) && year >= yearMinFor(sellerType) && year <= currentYearMax()) seed.year = year;
  const km = Number(param("km"));
  if (Number.isInteger(km) && km > 0 && km <= 1_000_000) seed.km = km;
  const price = Number(param("price"));
  if (Number.isInteger(price) && price > 0 && price <= 2_000_000) seed.purchase_price_chf = price;
  const gearbox = param("gearbox");
  if (isGearboxType(gearbox)) seed.gearbox = gearbox;
  const drivetrain = param("drivetrain");
  if (isDrivetrainType(drivetrain)) seed.drivetrain = drivetrain;

  const tg = param("tg").toUpperCase().replace(/[\s.\-]/g, "");
  if (/^[A-Z0-9]{6}$/.test(tg)) {
    seed.tg_nr = tg;
    // Step 1 decodes it once to fill fuel, gearbox, body and power.
    seed.tg_autodecode_pending = true;
  }
  return seed;
};

/**
 * A stored draft that is still only an earlier Rechner seed (Step 1 never
 * submitted, no photos, location or description, no listing row): a new
 * Rechner link replaces it instead of being dropped in its favour.
 */
const isUntouchedRechnerSeed = (d: Partial<ListingData>): boolean =>
  d.rechner_seed_pristine === true &&
  !d.id &&
  !(Array.isArray(d.images) && d.images.length > 0) &&
  !(typeof d.location === "string" && d.location.trim().length > 0) &&
  !(typeof d.description === "string" && d.description.trim().length > 0);

/**
 * When a Rechner link has to give way to real unsaved work, the «Gratis»
 * promise still holds: the free plan and no donation are carried over unless
 * that draft already stores the seller's own choice.
 */
const withRechnerFreeChoices = (d: Partial<ListingData>): Partial<ListingData> => ({
  ...d,
  ...((d as any).plan_choice_v2 === true ? {} : { price_plan: "standard" as const, plan_choice_v2: true }),
  ...((d as any).donation_choice_v2 === true ? {} : { donation_enabled: false, donation_choice_v2: true }),
});



// blob: preview URLs stored in a draft die with the tab that minted them. Try
// to rebuild each one from the IndexedDB-persisted guest photos (fresh object
// URL per file, matched in insertion order); anything unrecoverable is dropped
// so the wizard never claims photos it cannot publish.
const rehydrateGuestImagesInData = async (
  draftData: Partial<ListingData>,
  livePairs: GuestImagePair[]
): Promise<{ data: Partial<ListingData>; pairs: GuestImagePair[]; lostPhotos: number }> => {
  const images = Array.isArray(draftData.images) ? (draftData.images as string[]) : [];
  const blobUrls = images.filter((u) => typeof u === "string" && u.startsWith("blob:"));
  if (blobUrls.length === 0) return { data: draftData, pairs: livePairs, lostPhotos: 0 };

  const liveByUrl = new Map(livePairs.map((p) => [p.url, p]));
  const stored = await loadGuestImages();
  let storedIdx = 0;

  const nextPairs: GuestImagePair[] = [...livePairs];
  const urlReplacements = new Map<string, string | null>();
  // Photos added in another browser or on another device: not in this one's store.
  let lostPhotos = 0;

  for (const blobUrl of blobUrls) {
    if (liveByUrl.has(blobUrl)) {
      urlReplacements.set(blobUrl, blobUrl);
      continue;
    }
    const record = stored[storedIdx];
    storedIdx += 1;
    if (record) {
      const freshUrl = URL.createObjectURL(record.file);
      nextPairs.push({ url: freshUrl, file: record.file });
      urlReplacements.set(blobUrl, freshUrl);
      // Re-key the stored record to the live preview URL so a later removal
      // at Step 4 (which deletes by preview URL) finds it.
      void saveGuestImages([{ url: freshUrl, file: record.file }]);
      void removeGuestImage(record.previewUrl);
    } else {
      urlReplacements.set(blobUrl, null);
      lostPhotos += 1;
    }
  }

  const nextImages = images
    .map((u) => (u.startsWith("blob:") ? urlReplacements.get(u) ?? null : u))
    .filter((u): u is string => typeof u === "string");

  const coverIndex =
    typeof draftData.cover_image_index === "number" && draftData.cover_image_index < nextImages.length
      ? draftData.cover_image_index
      : 0;

  return {
    data: { ...draftData, images: nextImages, cover_image_index: coverIndex },
    pairs: nextPairs,
    lostPhotos,
  };
};

export default function ListingWizard() {
  const router = useRouter();
  const { toast } = useToast();
  const { user, profile } = useAuth();
  const isGarage = profile?.role === "garage";
  const isEditingExistingListing = typeof router.query.edit === "string" && router.query.edit.length > 0;

  const [currentStep, setCurrentStep] = useState(1);
  const [isComplete, setIsComplete] = useState(false);
  // For the loader: a page that published takes up no draft. Set together with
  // the state, so a draft lookup that ends right after the publish sees it.
  const isCompleteRef = useRef(false);
  const setIsCompleteSynced = useCallback((complete: boolean) => {
    isCompleteRef.current = complete;
    setIsComplete(complete);
  }, []);
  const [guestImageFiles, setGuestImageFiles] = useState<{ url: string; file: File }[]>([]);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [data, setData] = useState<ListingData>(() => createEmptyListingData());
  const dataRef = useRef(data);
  dataRef.current = data;
  // The data the open step was mounted with (Steps 1-3 read it only then).
  const mountedDataRef = useRef<Partial<ListingData>>(data);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isLoadingFromQuery, setIsLoadingFromQuery] = useState(true);
  const [autosaveState, setAutosaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Photos of a restored draft that only exist in another browser or on another device.
  const [lostGuestPhotos, setLostGuestPhotos] = useState(false);

  const draftSnapshotterRef = useRef<() => Partial<ListingData> | Promise<Partial<ListingData>>>(() => ({}));
  const autosaveInFlightRef = useRef(false);
  const lastAutosavedRef = useRef<string>("");
  const guestImageFilesRef = useRef(guestImageFiles);
  // Mirrors draftId synchronously, plus the in-flight insert (if any), so two
  // callers racing on "no draft yet" can't both insert. This is what used to
  // leave a freshly signed-up seller with two identical drafts: the post-sign-in
  // guest-draft migration and the autosave tick each created one.
  const draftIdRef = useRef<string | null>(null);
  const draftCreateRef = useRef<Promise<string> | null>(null);
  // Set when a step closes the draft (Step 5 clears it after publishing). An
  // autosave tick landing between that and setIsComplete(true) would otherwise
  // insert a fresh row for the listing that was just published.
  const draftClosedRef = useRef(false);
  // The guest draftKey this tab last read or wrote, captured together with the
  // payload. The other tab may remove the localStorage entry while this one is
  // still rehydrating photos, so the key must not be re-read only at insert time.
  const guestDraftKeyRef = useRef<string | null>(null);
  // A restored draft opens at the step where the seller stopped, once per
  // visit: the loader also re-runs on sign-in, when ?draft= is added and when
  // a signed-in tab is focused again, and none of those may move the step.
  const resumeAppliedRef = useRef(false);
  // The URL and account the page shows now. Loader runs can overlap (a
  // sign-in event while one awaits); rule 2 and rule 3 (the garage moves to
  // and from ?edit=) move the page only while it still shows the URL and
  // account their run started with. The loader's other URL changes don't ask.
  const shownQueryRef = useRef(router.query);
  shownQueryRef.current = router.query;
  const shownUserIdRef = useRef(user?.id ?? null);
  shownUserIdRef.current = user?.id ?? null;
  // This page holds a draft: a run restored one, or its autosave created one.
  // Until then, a later run (the first could not look for a draft, e.g. a
  // load error) may still open the draft at its step, as long as the seller
  // hasn't moved or touched anything.
  const holdsDraftRef = useRef(false);
  // The seller changed the step themselves (Weiter, Zurück, the progress bar).
  const sellerMovedRef = useRef(false);
  // Remounts the open step, so a form that reads the data only on mount shows
  // data a later run restored.
  const [stepsKey, setStepsKey] = useState(0);
  // The open step's own unsaved work its draft snapshot doesn't hold (Step 1's
  // Typenschein field before its lookup, a lookup still running).
  const stepBusyRef = useRef<() => boolean>(() => false);
  const registerStepBusy = useCallback((busy: () => boolean) => {
    stepBusyRef.current = busy;
  }, []);
  // A garage publish is running (Step 5): the seller stays on Step 5 and no
  // second publish starts in this wizard until it has ended. The lock lives as
  // long as this wizard: a page left and opened again starts with a new one.
  const garagePublishRunningRef = useRef(false);
  const [isPublishingGarage, setIsPublishingGarage] = useState(false);
  // The step a restore jumped to: that jump reports no listing_step.
  const restoreJumpStepRef = useRef<number | null>(null);
  const currentStepRef = useRef(currentStep);
  currentStepRef.current = currentStep;

  const setDraftIdSynced = useCallback((id: string | null) => {
    draftIdRef.current = id;
    if (id === null) draftCreateRef.current = null;
    else draftClosedRef.current = false;
    setDraftId(id);
  }, []);

  const setDraftIdFromStep = useCallback(
    (id: string | null) => {
      if (id === null) draftClosedRef.current = true;
      setDraftIdSynced(id);
    },
    [setDraftIdSynced]
  );

  const persistDraft = useCallback(
    async (draftData: Partial<ListingData>): Promise<string> => {
      if (!user) throw new Error("persistDraft requires a signed-in user");

      if (!draftIdRef.current && draftCreateRef.current) {
        // Another caller is already inserting; wait for its row and update it.
        await draftCreateRef.current;
      }

      const existingId = draftIdRef.current;
      if (existingId) {
        await updateListingDraft({ user, draftId: existingId, data: draftData });
        return existingId;
      }

      // Reuse the pending guest draft's id (if any) so another tab migrating the
      // same guest draft converges on this row. Every create in this tab —
      // autosave or migration, whichever wins — uses it. Only a key this tab
      // itself read or wrote counts: a tab that never touched the guest payload
      // (edit mode, ?draft=, garage) must not claim it, or a later migration
      // would 23505 into that unrelated draft and overwrite it.
      const isExistingListingDraft = typeof draftData.id === "string" && draftData.id.length > 0;
      const preferredId = isExistingListingDraft ? null : guestDraftKeyRef.current;
      const createPromise = (async () => {
        let id: string;
        try {
          id = (await createListingDraft({ user, data: draftData, id: preferredId ?? undefined })).id;
        } catch (e) {
          if (!preferredId || (e as { code?: string } | null)?.code !== "23505") throw e;
          // Another tab already migrated this guest draft: adopt its row. If it
          // isn't ours to update (shouldn't happen), fall back to a fresh row.
          try {
            id = (await updateListingDraft({ user, draftId: preferredId, data: draftData })).id;
          } catch {
            id = (await createListingDraft({ user, data: draftData })).id;
          }
        }
        draftIdRef.current = id;
        holdsDraftRef.current = true;
        guestDraftKeyRef.current = null;
        setDraftId(id);
        return id;
      })();
      draftCreateRef.current = createPromise;
      try {
        const id = await createPromise;
        if (router.isReady && router.query.draft !== id) {
          // router.query can be the snapshot from before the Rechner params
          // were stripped; never put them back.
          const query: Record<string, string | string[] | undefined> = { ...router.query, draft: id };
          for (const key of RECHNER_SEED_PARAMS) delete query[key];
          await router.replace({ pathname: router.pathname, query }, undefined, {
            shallow: true,
          });
        }
        return id;
      } finally {
        if (draftCreateRef.current === createPromise) draftCreateRef.current = null;
      }
    },
    [router, user]
  );

  useEffect(() => {
    guestImageFilesRef.current = guestImageFiles;
  }, [guestImageFiles]);

  const registerDraftSnapshotter = useCallback(
    (snapshotter: () => Partial<ListingData> | Promise<Partial<ListingData>>) => {
      draftSnapshotterRef.current = snapshotter;
    },
    []
  );

  const updateData = useCallback((updates: Partial<ListingData>) => {
    setData((prev) => ({ ...prev, ...updates }));
  }, []);

  const getMaxPhotos = useCallback(() => {
    // Garages skip the plan step entirely, so their drafts keep the default
    // price_plan "standard" — which used to cap a CHF 599/month dealer at 5
    // photos, fewer than a private seller on the CHF 50 plan. Their photo
    // allowance comes from the garage package, not from a per-listing plan.
    if (isGarage) return GARAGE_MAX_PHOTOS;
    if (data.price_plan === "extended" || data.price_plan === "unlimited") return 15;
    return 5;
  }, [data.price_plan, isGarage]);

  useEffect(() => {
    if (isGarage && currentStep === 3) setCurrentStep(4);
  }, [currentStep, isGarage]);

  // Returning from a Stripe redirect (TWINT, some 3DS cards): Stripe sends the
  // buyer back to /inserat-erstellen?payment_confirmed=true&payment_intent_...
  // Jump straight to Step 5 so its payment-confirmation effect runs and shows
  // the success screen, instead of dumping the user on an empty Step 1.
  useEffect(() => {
    if (!router.isReady) return;
    if (router.query.payment_confirmed === "true") {
      setCurrentStep(5);
    }
  }, [router.isReady, router.query.payment_confirmed]);

  const nextStep = useCallback(() => {
    sellerMovedRef.current = true;
    setCurrentStep((prev) => {
      if (prev >= 5) return prev;

      if (prev === 1) return 2;
      if (prev === 2) return isGarage ? 4 : 3;
      if (prev === 3) return 4;
      if (prev === 4) return 5;

      return prev + 1;
    });
  }, [isGarage]);

  const prevStep = useCallback(() => {
    if (garagePublishRunningRef.current) return;
    sellerMovedRef.current = true;
    setCurrentStep((prev) => {
      if (prev <= 1) return prev;

      if (prev === 5) return 4;
      if (prev === 4) return isGarage ? 2 : 3;
      if (prev === 3) return 2;
      if (prev === 2) return 1;

      return prev - 1;
    });
  }, [isGarage]);

  // How far the progress bar may jump forward: up to the furthest step
  // reached, as long as every step before it still passes its check.
  const furthestStep = useMemo(
    () => computeResumeStep(data, { isGarage, isEditingExistingListing }),
    [data, isGarage, isEditingExistingListing]
  );

  // A step keeps its input in its own form until «Weiter», so a forward jump
  // would drop a change. This is the open step's draft snapshot (what «Weiter»
  // would save) from the moment the seller first touched it, by pointer, key
  // or click: null while untouched, "unknown" if it couldn't be read then or
  // input arrived before any touch (autofill). A forward jump compares the
  // snapshot with it, which also catches plan cards, switches and pickers that
  // fire no input event. Not compared with the saved data: a step shows some
  // values differently from how «Weiter» saves them (an empty price as 0).
  const stepBaselineRef = useRef<Partial<ListingData> | "unknown" | null>(null);

  const jumpToStep = useCallback(
    async (step: number) => {
      if (step === currentStep || garagePublishRunningRef.current) return;
      if (step < currentStep) {
        sellerMovedRef.current = true;
        setCurrentStep(step);
        return;
      }
      if (step > furthestStep) return;
      const baseline = stepBaselineRef.current;
      let unsaved = false;
      // What a touched step shows when it lets the jump through.
      let shown: Partial<ListingData> | null = null;
      if (baseline !== null) {
        try {
          const live = (await Promise.resolve(draftSnapshotterRef.current?.() ?? {})) ?? {};
          // An empty snapshot: the step keeps nothing of its own (Step 4 puts
          // photos straight into the data).
          unsaved =
            Object.keys(live).length > 0 &&
            (baseline === "unknown" || hasUnsavedStepInput(live, baseline, DERIVED_STEP_KEYS));
          if (!unsaved && Object.keys(live).length > 0) shown = live;
        } catch {
          unsaved = true;
        }
      }
      if (unsaved) {
        toast({
          title: "Erst speichern",
          description: "Mit «Weiter» übernimmst du deine Änderungen in diesem Schritt.",
        });
        return;
      }
      // The data can hold a value the seller has since undone on screen
      // («Entwurf speichern», a draft reload on tab return or Step 2's sync
      // wrote it): the step's values go along, as the autosave keeps them.
      if (shown) updateData(shown);
      sellerMovedRef.current = true;
      setCurrentStep(step);
    },
    [currentStep, furthestStep, toast, updateData]
  );

  const contextValue: WizardContextType = useMemo(
    () => ({
      data,
      updateData,
      currentStep,
      setCurrentStep,
      nextStep,
      prevStep,
      isComplete,
      setIsComplete: setIsCompleteSynced,
      getMaxPhotos,
      guestImageFiles,
      setGuestImageFiles,
      draftId,
      setDraftId: setDraftIdFromStep,
      persistDraft,
      registerDraftSnapshotter,
      registerStepBusy,
      furthestStep,
      jumpToStep,
      garagePublishRunningRef,
      isPublishingGarage,
      setIsPublishingGarage,
    }),
    [
      data,
      updateData,
      currentStep,
      nextStep,
      prevStep,
      isComplete,
      setIsCompleteSynced,
      getMaxPhotos,
      guestImageFiles,
      draftId,
      setDraftIdFromStep,
      persistDraft,
      registerDraftSnapshotter,
      registerStepBusy,
      furthestStep,
      jumpToStep,
      isPublishingGarage,
    ]
  );

  // The furthest step reached, kept with the draft (guest localStorage and
  // listing_drafts.data) so a restored draft reopens there. Only ever raised:
  // a re-loaded copy of the draft (the loader re-runs on sign-in and tab
  // focus) can hold an older, lower value. Not while a draft is still loading:
  // its own value comes with it.
  const furthestReachedRef = useRef(0);
  const storedFurthestStep = typeof data.furthest_step === "number" ? data.furthest_step : 0;
  useEffect(() => {
    if (isLoadingFromQuery) return;
    const furthest = Math.max(furthestReachedRef.current, storedFurthestStep, currentStep);
    furthestReachedRef.current = furthest;
    if (storedFurthestStep !== furthest) {
      setData((prev) => ({
        ...prev,
        furthest_step: Math.max(furthest, typeof prev.furthest_step === "number" ? prev.furthest_step : 0),
      }));
    }
  }, [currentStep, isLoadingFromQuery, storedFurthestStep]);

  // A new step starts untouched; the photo note ends after Step 4.
  useEffect(() => {
    stepBaselineRef.current = null;
    if (currentStep > 4) setLostGuestPhotos(false);
  }, [currentStep]);

  // The data a step reads when it mounts: on a step change, a remount, and
  // when loading ends and the first step appears.
  useEffect(() => {
    mountedDataRef.current = dataRef.current;
  }, [currentStep, stepsKey, isLoadingFromQuery]);

  // Read through a ref so the loader below doesn't re-run on every router change.
  const persistDraftRef = useRef(persistDraft);
  persistDraftRef.current = persistDraft;

  // The loader re-runs on sign-in (Step 5) and when ?draft= is added; the
  // Rechner seed must only ever apply on the first run, and once it has, no
  // later run may swap the seeded wizard for an older server draft.
  const rechnerSeedHandledRef = useRef(false);
  const rechnerSeededRef = useRef(false);

  useEffect(() => {
    if (!router.isReady) return;

    const run = async () => {
      // A run after the first (sign-in, ?draft= added, tab focus): the steps
      // are already on screen.
      const laterRun = resumeAppliedRef.current;
      try {
        const draftQuery = router.query.draft;
        const editQuery = router.query.edit;
        // Another run (or the seller) moved the page on since this run started,
        // or another account signed in: this run must not move the page. Its
        // replace could target the URL already shown, and no run would end
        // the loading.
        const pageMovedOn = () =>
          shownQueryRef.current.draft !== draftQuery ||
          shownQueryRef.current.edit !== editQuery ||
          shownUserIdRef.current !== (user?.id ?? null);

        // A Rechner link only seeds a fresh wizard: never an edit, an explicit
        // draft, a garage, or unsaved local work (handled below).
        let rechnerSeed: Partial<ListingData> | null = null;
        if (!rechnerSeedHandledRef.current) {
          rechnerSeedHandledRef.current = true;
          // A seed never opens an edit, so the account decides the Baujahr floor.
          const seed = readRechnerSeed(router.query, isGarage ? "garage" : "private");
          if (seed) {
            // Drop the link's params so a reload, the Stripe return URL or the
            // draft URL never carries them again (persistDraft keeps the query).
            // Not awaited: the seed has to land in this same tick, before a
            // concurrent run of this effect can mount Step 1 with empty data
            // (Step 1 reads its form values only once, on mount).
            const rest = { ...router.query };
            for (const key of RECHNER_SEED_PARAMS) delete rest[key];
            void router.replace({ pathname: router.pathname, query: rest }, undefined, { shallow: true });
            if (typeof draftQuery !== "string" && typeof editQuery !== "string" && !isGarage) {
              rechnerSeed = seed;
            }
          }
        }
        const applyRechnerSeed = (seed: Partial<ListingData>) => {
          rechnerSeededRef.current = true;
          setData(() => ({ ...createEmptyListingData(), ...seed }));
          toast({
            title: "Fahrzeugdaten übernommen",
            description: "Ergänze die restlichen Angaben – das Standard-Inserat ist gratis.",
          });
        };
        const keptOpenDraftToast = () =>
          toast({
            title: "Offener Entwurf geöffnet",
            description:
              "Du hast noch ein begonnenes Inserat. Die Daten aus dem Rechner wurden deshalb nicht übernommen.",
          });

        // Opens a restored draft at the step where the seller stopped: the
        // furthest step reached (stored with the draft; derived from the data
        // for drafts saved before it was stored), unless an earlier step no
        // longer passes its check. Photos that stayed in another browser send
        // the seller to the photo step. Called once the photos are rehydrated
        // and before the steps render; applies once per visit, only forward,
        // never over a Stripe return or an edit. Returns the furthest step to
        // keep with the draft. A later run restores data only, except when no
        // run has restored a draft yet (the first could not look for one) and
        // the seller hasn't moved or touched anything since.
        // The seller moved through the steps, or changed something in the open
        // one since they first touched it.
        const workInProgress = (): boolean => {
          if (sellerMovedRef.current || stepBusyRef.current()) return true;
          const baseline = stepBaselineRef.current;
          if (baseline === null) return false;
          if (baseline === "unknown") return true;
          try {
            const live = draftSnapshotterRef.current?.() ?? {};
            return live instanceof Promise || hasUnsavedStepInput(live, baseline, DERIVED_STEP_KEYS);
          } catch {
            return true;
          }
        };

        const resumeAt = (restored: Partial<ListingData>, lostPhotos: number): number | undefined => {
          const stored = typeof restored.furthest_step === "number" ? restored.furthest_step : undefined;
          if (lostPhotos > 0) setLostGuestPhotos(true);
          if (resumeAppliedRef.current && (holdsDraftRef.current || workInProgress())) return stored;
          resumeAppliedRef.current = true;
          holdsDraftRef.current = true;
          if (router.query.payment_confirmed === "true" || typeof editQuery === "string") return stored;
          const step = resumeStepForRestore({ ...createEmptyListingData(), ...restored }, { isGarage, lostPhotos });
          if (step > currentStepRef.current) {
            restoreJumpStepRef.current = step;
            setCurrentStep(step);
          }
          return Math.max(stored ?? 0, step);
        };

        // A later run that restored data into an open form step the seller
        // hasn't touched: remount it, since Steps 1-3 read the data only on
        // mount (otherwise the autosave would write their old values back).
        // Not Steps 4 and 5: they follow the data (Step 4's photo list too),
        // and Step 5's card form must survive a tab switch.
        const showRestored = (restored: Partial<ListingData>) => {
          if (!laterRun || currentStepRef.current > 3 || workInProgress()) return;
          // Only what the open form doesn't show yet: compared with the data it
          // was mounted with, on the keys the restore carries (a draft that just
          // repeats this tab's autosave changes nothing).
          if (!changesSellerFields(mountedDataRef.current, restored, DERIVED_STEP_KEYS)) return;
          stepBaselineRef.current = null;
          setStepsKey((key) => key + 1);
        };

        // The listing row a draft is linked to. A row confirmed gone (e.g.
        // hard-deleted by the draft sweep) drops the stale id, so the next
        // submit creates a fresh row instead of updating a ghost; not on a
        // failed check.
        const readLinkedListing = async (listingId: unknown): Promise<{ listing: unknown; gone: boolean }> => {
          if (typeof listingId !== "string" || listingId.length === 0) return { listing: null, gone: false };
          try {
            const listing = await getListingByIdForOwner(listingId, user);
            if (listing) return { listing, gone: false };
            return { listing: null, gone: (await checkOwnedListingExists(listingId, user)) === false };
          } catch (e) {
            console.warn("Could not refresh listing while loading draft:", e);
            return { listing: null, gone: false };
          }
        };

        // A draft with its linked row read back: the row's values, or the
        // draft's newer ones while the row is still the version the draft was
        // saved against (restoredFromDraftAndRow).
        const withLinkedListing = async (draftData: Partial<ListingData>): Promise<Partial<ListingData>> => {
          const linked = await readLinkedListing(draftData.id);
          if (linked.listing) {
            const base = { ...createEmptyListingData(), ...draftData } as ListingData;
            return { ...base, ...restoredFromDraftAndRow({ draft: draftData, listing: linked.listing, prev: base }) };
          }
          return linked.gone ? { ...draftData, ...WITHOUT_ROW } : draftData;
        };

        // A later run that read back this page's own draft: only the linked
        // row comes in, and only if it changed since this page last matched it
        // (a «Weiter» on another device, an admin), as a changed row wins in
        // any restore. A row confirmed gone drops its id.
        const refreshLinkedListing = async () => {
          const linked = await readLinkedListing(dataRef.current.id);
          if (linked.gone) {
            setData((prev) => ({ ...prev, ...WITHOUT_ROW }));
            return;
          }
          const listing = linked.listing;
          if (!listing || listingRowVersion(listing) === dataRef.current.listing_row_version) return;
          const fromRow = {
            ...toWizardPatchFromListing(listing, { ...createEmptyListingData(), ...dataRef.current } as ListingData),
            ...rowAlignment(listing),
          };
          setData((prev) => ({ ...prev, ...fromRow }));
          showRestored(fromRow);
        };

        if (!user) {
          // Guest: restore an in-progress listing from localStorage (if any) so
          // reopening the page — or returning after email confirmation — resumes
          // where they left off. Only applies to a fresh, non-edit visit, and not
          // once this wizard was seeded from a Rechner link: the seed is newer
          // than whatever localStorage still holds until the next autosave.
          if (!rechnerSeededRef.current && typeof editQuery !== "string" && typeof window !== "undefined") {
            try {
              const raw = window.localStorage.getItem(GUEST_DRAFT_KEY);
              if (raw) {
                const parsed = JSON.parse(raw) as { data?: Partial<ListingData>; draftKey?: unknown };
                guestDraftKeyRef.current = toGuestDraftKey(parsed?.draftKey);
                const restored = parsed?.data;
                if (rechnerSeed && restored && isUntouchedRechnerSeed(restored)) {
                  // Only an earlier Rechner seed: the new link replaces it.
                } else if (restored && hasAnyUserInput({ ...createEmptyListingData(), ...restored } as ListingData)) {
                  const keep = rechnerSeed ? withRechnerFreeChoices(restored) : restored;
                  const { data: hydrated, pairs, lostPhotos } = await rehydrateGuestImagesInData(
                    { ...keep, id: undefined },
                    guestImageFilesRef.current
                  );
                  setGuestImageFiles(pairs);
                  const furthest = resumeAt({ ...hydrated, id: undefined }, lostPhotos);
                  setData((prev) => ({
                    ...prev,
                    ...hydrated,
                    id: undefined,
                    ...(furthest ? { furthest_step: furthest } : {}),
                  }));
                  // The guest draft is the only copy of that work: it wins.
                  if (rechnerSeed) keptOpenDraftToast();
                  rechnerSeed = null;
                }
              }
            } catch {
              /* ignore malformed local draft */
            }
          }
          if (rechnerSeed) applyRechnerSeed(rechnerSeed);
          setIsLoadingFromQuery(false);
          return;
        }

        // A garage's ?edit= page always opens from the listing row, also with a
        // ?draft= next to it («Entwurf speichern» adds one). A garage draft is
        // restored without the row's id and status (below): read here, it would
        // turn the edit into a new listing and the next save would insert a
        // second row for the same car.
        const opensFromListingRow = garageOpensListingFromRow(isGarage, editQuery);

        if (typeof draftQuery === "string" && draftQuery.length > 0 && !opensFromListingRow) {
          const draft = await getListingDraftById({ user, draftId: draftQuery });
          // A later run reading back the draft this page holds, in a version
          // it saved or restored itself: the page has all of it and may have
          // moved on since (an edit undone after the last autosave), so the
          // draft restores nothing. Only for the draft this page holds: the
          // versions are known per tab, and an earlier wizard in this tab may
          // have seen the draft this one couldn't load.
          if (draft && laterRun && draft.id === draftIdRef.current && isKnownDraftVersion(draft)) {
            if (!isGarage) await refreshLinkedListing();
            setIsLoadingFromQuery(false);
            return;
          }
          // A draft this page doesn't hold, found while the seller works on
          // something new (the first load failed): as in the resume path below,
          // the new work keeps its own draft and this one stays as it is.
          if (draft && laterRun && draft.id !== draftIdRef.current && workInProgress()) {
            setIsLoadingFromQuery(false);
            return;
          }
          if (draft) {
            // The same from the draft's side: a garage draft that carries a
            // listing id belongs to that listing (saved while it was edited;
            // the draft of a new garage listing never stores one). The page
            // moves to that listing's edit page instead of taking the draft
            // over as a new listing. A row confirmed gone leaves the draft to
            // be restored as a new listing below; after a failed check nothing
            // is restored.
            const editedListingId = isGarage ? draftListingId(draft.data) : null;
            if (editedListingId) {
              const linked = await readLinkedListing(editedListingId);
              if (linked.listing) {
                if (pageMovedOn()) return;
                // Also on a later run (the first load failed): the open step
                // unmounts and is mounted again with the listing.
                setIsLoadingFromQuery(true);
                await router.replace(
                  { pathname: router.pathname, query: editListingQuery(router.query, editedListingId, RECHNER_SEED_PARAMS) },
                  undefined,
                  { shallow: true }
                );
                // Still loading: the run for the new URL opens the listing.
                return;
              }
              if (!linked.gone) throw new Error("Could not read the listing a garage draft belongs to");
            }
            setDraftIdSynced(draft.id);
            const draftDataRaw = (draft.data as any) ?? {};
            if (isGarage) {
              const { id: _id, status: _status, ...rest } = draftDataRaw ?? {};
              // Photos added before the sign-in are previews of files in this
              // browser: rebuilt as for a private seller, and those that
              // stayed in another browser send the seller to the photo step.
              const { data: hydrated, pairs, lostPhotos } = await rehydrateGuestImagesInData(
                rest as Partial<ListingData>,
                guestImageFilesRef.current
              );
              setGuestImageFiles(pairs);
              // Nor the id, status and row fields of a listing this page held before.
              setData((prev) => ({ ...prev, ...(hydrated as any), ...WITHOUT_ROW, status: undefined }));
              const furthest = resumeAt({ ...hydrated, ...WITHOUT_ROW }, lostPhotos);
              if (furthest) setData((prev) => ({ ...prev, furthest_step: furthest }));
            } else {
              const { data: hydrated, pairs, lostPhotos } = await rehydrateGuestImagesInData(
                draftDataRaw as Partial<ListingData>,
                guestImageFilesRef.current
              );
              setGuestImageFiles(pairs);
              // The data as it stands once the linked listing row is read back.
              const restored = await withLinkedListing(hydrated);
              const furthest = resumeAt(restored, lostPhotos);
              setData((prev) => ({ ...prev, ...(restored as any), ...(furthest ? { furthest_step: furthest } : {}) }));
              showRestored(restored);
            }
            rememberDraftVersion(draft);
          }
          setIsLoadingFromQuery(false);
          return;
        }

        if (typeof editQuery === "string" && editQuery.length > 0) {
          let listing = await getListingByIdForOwner(editQuery, user);
          // A garage's edit page whose listing is gone, with the draft saved on
          // it next to it: the draft opens on its own, where the check above
          // finds the listing gone and restores the draft as a new listing.
          // When the page opens, and on a later run (a tab return) only while
          // the page holds neither that listing nor new work of the seller. A
          // page that edited the listing keeps its id and status, and the run
          // for the new URL would not restore the draft it saved itself: it
          // stays as before.
          const opensDraftInstead = !laterRun || (dataRef.current.id !== editQuery && !workInProgress());
          if (opensDraftInstead && !listing && opensFromListingRow && typeof draftQuery === "string" && draftQuery.length > 0) {
            const linked = await readLinkedListing(editQuery);
            if (linked.gone) {
              if (pageMovedOn()) return;
              setIsLoadingFromQuery(true);
              await router.replace({ pathname: router.pathname, query: withoutEditQuery(router.query) }, undefined, {
                shallow: true,
              });
              // Still loading: the run for the new URL restores the draft.
              return;
            }
            // The first read failed and this one found the row: it opens.
            listing = linked.listing as typeof listing;
          }
          // A later run (a tab return) that reads back the listing this page
          // edits, unchanged since the page last matched it, brings nothing:
          // what isn't saved yet stays (a looked-up Typenschein, photos added
          // or removed on Step 4), and Step 5 still compares a plan picked on
          // Step 3 with the paid one. A row changed elsewhere still comes in.
          const unchanged =
            laterRun &&
            listing &&
            (listing as { id?: unknown }).id === dataRef.current.id &&
            listingRowVersion(listing) === dataRef.current.listing_row_version;
          if (listing && !unchanged) {
            setDraftIdSynced(null);
            setData((prev) => ({
              ...prev,
              ...toWizardPatchFromListing(listing, prev),
              ...rowAlignment(listing),
            }));
          }
          setIsLoadingFromQuery(false);
          return;
        }

        // Signed-in visit without an explicit draft/edit target: don't start
        // from scratch while recoverable work exists. This is the path a seller
        // lands on after the signup email round trip — before this check, their
        // guest draft was silently ignored and the wizard came up empty.
        // Not on a Stripe return: Step 5 closes the draft the page holds once
        // the payment is confirmed, so it must not hold one picked up here.
        if (!isGarage && typeof window !== "undefined" && router.query.payment_confirmed !== "true") {
          // 1) A guest draft in localStorage is unmigrated pre-sign-in work
          //    (it is removed once a server draft owns the state). Adopt it.
          let guestDraft: Partial<ListingData> | null = null;
          try {
            const raw = window.localStorage.getItem(GUEST_DRAFT_KEY);
            const parsed = raw ? (JSON.parse(raw) as { data?: Partial<ListingData>; draftKey?: unknown }) : null;
            guestDraft = parsed?.data ?? null;
            if (guestDraft) guestDraftKeyRef.current = toGuestDraftKey(parsed?.draftKey);
          } catch {
            guestDraft = null;
          }

          if (rechnerSeed && guestDraft && isUntouchedRechnerSeed(guestDraft)) {
            // Only an earlier Rechner seed: drop it, the new link replaces it.
            window.localStorage.removeItem(GUEST_DRAFT_KEY);
            guestDraft = null;
          }

          if (guestDraft && hasAnyUserInput({ ...createEmptyListingData(), ...guestDraft } as ListingData)) {
            const { data: hydrated, pairs, lostPhotos } = await rehydrateGuestImagesInData(
              { ...(rechnerSeed ? withRechnerFreeChoices(guestDraft) : guestDraft), id: undefined },
              guestImageFilesRef.current
            );
            setGuestImageFiles(pairs);
            const furthest = resumeAt({ ...hydrated, id: undefined }, lostPhotos);
            const migrated = furthest ? { ...hydrated, furthest_step: furthest } : hydrated;
            setData((prev) => ({ ...prev, ...migrated, id: undefined }));
            try {
              await persistDraftRef.current(migrated);
              window.localStorage.removeItem(GUEST_DRAFT_KEY);
            } catch (e) {
              console.warn("Could not migrate guest draft to a server draft:", e);
            }
            if (rechnerSeed) {
              keptOpenDraftToast();
            } else {
              toast({
                title: "Entwurf wiederhergestellt",
                description: "Dein begonnenes Inserat wurde übernommen.",
              });
            }
            setIsLoadingFromQuery(false);
            return;
          }

          // 2) Otherwise resume the newest server draft that contains real work
          //    (empty autosave shells are skipped). Not for a Rechner link: the
          //    seller asked to list the car they just valued, and server drafts
          //    stay safe in the dashboard's draft list.
          // On a later run (the first could not look), only into a wizard that
          // holds no draft and that the seller hasn't started working in: new
          // work gets its own draft and the older one stays in the dashboard's
          // list, instead of the two being mixed. A page that holds or closed a
          // draft (a publish removes ?draft=) never takes up another one, nor
          // does a page that published.
          // Except its own: this page restored the guest draft before the
          // sign-in and another tab migrated it since (the server draft has the
          // guest draft's key as its id). Then only that draft comes in.
          const ownGuestDraftId =
            laterRun && holdsDraftRef.current && draftIdRef.current === null && !draftClosedRef.current
              ? guestDraftKeyRef.current
              : null;
          const mayResume = () =>
            !laterRun ||
            !(
              isCompleteRef.current ||
              (holdsDraftRef.current && !ownGuestDraftId) ||
              draftIdRef.current !== null ||
              draftClosedRef.current ||
              workInProgress()
            );
          if (!rechnerSeed && !rechnerSeededRef.current && mayResume()) {
            try {
              const drafts = await getMyListingDrafts({ user });
              const resumable = drafts.find(
                (d) =>
                  (!ownGuestDraftId || d.id === ownGuestDraftId) &&
                  hasAnyUserInput({ ...createEmptyListingData(), ...(d.data as any) } as ListingData)
              );
              const found = resumable
                ? await (async () => {
                    const { data: hydrated, pairs, lostPhotos } = await rehydrateGuestImagesInData(
                      resumable.data,
                      guestImageFilesRef.current
                    );
                    // With the linked row read back now, as the ?draft= run that
                    // follows does, so the step is chosen from the data it shows.
                    return { restored: await withLinkedListing(hydrated), pairs, lostPhotos };
                  })()
                : null;
              // The seller may have started while the lookups ran: then their new
              // work gets its own draft and the found one stays in the list.
              if (resumable && found && mayResume()) {
                const { restored, pairs, lostPhotos } = found;
                setDraftIdSynced(resumable.id);
                setGuestImageFiles(pairs);
                const furthest = resumeAt(restored, lostPhotos);
                setData((prev) => ({
                  ...prev,
                  ...(restored as any),
                  ...(furthest ? { furthest_step: furthest } : {}),
                }));
                showRestored(restored);
                rememberDraftVersion(resumable);
                await router.replace(
                  { pathname: router.pathname, query: { ...router.query, draft: resumable.id } },
                  undefined,
                  { shallow: true }
                );
                toast({
                  title: "Entwurf wiederhergestellt",
                  description: "Du kannst dein begonnenes Inserat fortsetzen.",
                });
                setIsLoadingFromQuery(false);
                return;
              }
            } catch (e) {
              console.warn("Could not check for resumable drafts:", e);
            }
          }
        }

        // Clean create (no draft, no edit, nothing to resume): every new
        // listing is a Direktkauf — a Leasingübernahme is offered as an option
        // inside Step 2, so the old ?deal_type= deep-link no longer seeds a
        // pure lease_takeover.
        if (rechnerSeed) applyRechnerSeed(rechnerSeed);
        setIsLoadingFromQuery(false);
      } catch (e) {
        setIsLoadingFromQuery(false);
        toast({
          title: "Entwurf konnte nicht geladen werden",
          description: "Bitte versuche es erneut.",
          variant: "destructive",
        });
      } finally {
        // The step only moves on the first load of this visit, restored or
        // not: later runs (sign-in, ?draft=, tab focus) merge data only.
        resumeAppliedRef.current = true;
      }
    };

    void run();
  }, [isGarage, router.isReady, router.query.draft, router.query.edit, router.query.deal_type, setDraftIdSynced, toast, user]);

  const onSaveDraft = useCallback(async () => {
    if (isSavingDraft) return;

    if (!user) {
      // Guests: the wizard mirrors state to localStorage continuously, so a
      // manual save just captures the live form state and confirms — the
      // server-side draft is created after sign-in at Step 5.
      try {
        const livePatch = (await Promise.resolve(draftSnapshotterRef.current?.() ?? {})) ?? {};
        const draftData = { ...data, ...livePatch };
        if (!hasAnyUserInput(draftData as ListingData)) {
          toast({
            title: "Noch nichts zu speichern",
            description: "Fülle mindestens ein Feld aus, um einen Entwurf zu speichern.",
          });
          return;
        }
        updateData(draftData);
        toast({
          title: "Entwurf gespeichert",
          description: "Dein Entwurf ist auf diesem Gerät gespeichert und wird beim Anmelden übernommen.",
        });
      } catch {
        toast({
          title: "Entwurf konnte nicht gespeichert werden",
          description: "Bitte versuche es erneut.",
          variant: "destructive",
        });
      }
      return;
    }

    setIsSavingDraft(true);
    try {
      let livePatch: Partial<ListingData> = {};
      try {
        livePatch = (await Promise.resolve(draftSnapshotterRef.current?.() ?? {})) ?? {};
      } catch (e) {
        console.warn("Could not capture live draft snapshot:", e);
      }

      let draftData: Partial<ListingData> = { ...data, ...livePatch };
      if (!isGarage || isEditingExistingListing) {
        if (typeof data.id === "string" && data.id.length > 0) {
          (draftData as any).id = data.id;
        }
      } else {
        delete (draftData as any).id;
      }

      if (draftId) {
        try {
          const existing = await getListingDraftById({ user, draftId });
          if (existing?.data) {
            draftData = { ...(existing.data as any), ...(draftData as any) };
          }
        } catch (e) {
          console.warn("Could not load existing draft before saving:", e);
        }
      }

      if (!hasAnyUserInput(draftData as ListingData)) {
        toast({
          title: "Noch nichts zu speichern",
          description: "Fülle mindestens ein Feld aus, um einen Entwurf zu speichern.",
        });
        return;
      }

      updateData(draftData);

      await persistDraft(draftData);
      toast({ title: "Entwurf gespeichert" });
    } catch (e) {
      toast({
        title: "Speichern fehlgeschlagen",
        description: "Bitte versuche es erneut.",
        variant: "destructive",
      });
    } finally {
      setIsSavingDraft(false);
    }
  }, [data, draftId, isEditingExistingListing, isGarage, isSavingDraft, persistDraft, toast, updateData, user]);

  // Continuous autosave: periodically capture the active step's live form values
  // (via the snapshotter) plus committed wizard data, and upsert the draft with
  // last-write-wins. Purely additive — the explicit "Entwurf speichern" button
  // and per-step draft writes keep working; this just means work is never lost.
  const runAutosave = useCallback(async () => {
    if (isLoadingFromQuery || isEditingExistingListing || isComplete || draftClosedRef.current) return;
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("payment_confirmed") === "true") {
      return;
    }
    if (autosaveInFlightRef.current) return;

    let livePatch: Partial<ListingData> = {};
    try {
      livePatch = (await Promise.resolve(draftSnapshotterRef.current?.() ?? {})) ?? {};
    } catch {
      livePatch = {};
    }

    const draftData: Partial<ListingData> = { ...data, ...livePatch };
    if ((isGarage && !isEditingExistingListing) || !user) {
      delete (draftData as any).id;
    } else if (typeof data.id === "string" && data.id.length > 0) {
      (draftData as any).id = data.id;
    }

    if (!hasAnyUserInput(draftData as ListingData)) return;

    const snapshot = JSON.stringify(draftData);
    if (snapshot === lastAutosavedRef.current) return;

    // Guest (not logged in): keep the draft in localStorage so nothing is lost
    // before they sign in at the final step. Server-side drafts need a user_id.
    if (!user) {
      try {
        const draftKey = guestDraftKeyRef.current ?? readGuestDraftKey() ?? newGuestDraftKey();
        guestDraftKeyRef.current = draftKey;
        window.localStorage.setItem(
          GUEST_DRAFT_KEY,
          JSON.stringify({ savedAt: new Date().toISOString(), draftKey, data: draftData })
        );
        lastAutosavedRef.current = snapshot;
        setAutosaveState("saved");
      } catch {
        setAutosaveState("error");
      }
      return;
    }

    autosaveInFlightRef.current = true;
    setAutosaveState("saving");
    try {
      await persistDraft(draftData);
      lastAutosavedRef.current = snapshot;
      setAutosaveState("saved");
      // The server draft now owns the state; drop the pre-sign-in mirror so a
      // later fresh visit resumes the server draft instead of re-migrating a
      // stale local copy into a duplicate.
      try {
        window.localStorage.removeItem(GUEST_DRAFT_KEY);
      } catch {
        /* ignore */
      }
    } catch (e) {
      console.warn("Autosave failed:", e);
      setAutosaveState("error");
    } finally {
      autosaveInFlightRef.current = false;
    }
  }, [data, isComplete, isEditingExistingListing, isGarage, isLoadingFromQuery, persistDraft, user]);

  useEffect(() => {
    const interval = setInterval(() => {
      void runAutosave();
    }, 4000);
    return () => clearInterval(interval);
  }, [runAutosave]);

  // Latest deal type for the listeners/effects below without re-binding them.
  const dealTypeRef = useRef<AnalyticsDealType>(toDealType(data));
  dealTypeRef.current = toDealType(data);

  // GA4 listing_start: the first meaningful interaction with the creation
  // form, i.e. the first input/change event from any field — merely opening
  // the page or clicking around does not count. Native capture-phase
  // listeners on the steps container so Radix controls (whose hidden bubble
  // inputs dispatch bubbling change events) count alongside plain inputs.
  // Once per browser session, so reloads, draft resumes and the Stripe
  // redirect return don't fire it again; editing an existing listing is not a
  // creation start.
  const stepsContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = stepsContainerRef.current;
    if (!el) return;
    // Capture phase on this container: runs before the touched control's own
    // handlers (React handles clicks at the root, after this) change anything.
    const captureBaseline = () => {
      if (stepBaselineRef.current !== null) return;
      try {
        const snapshot = draftSnapshotterRef.current?.() ?? {};
        if (snapshot instanceof Promise) {
          stepBaselineRef.current = "unknown";
          return;
        }
        // Still empty while the step's code loads, and for a step without a
        // snapshot (Step 4): the next touch tries again.
        if (Object.keys(snapshot).length > 0) stepBaselineRef.current = snapshot;
      } catch {
        stepBaselineRef.current = "unknown";
      }
    };
    // Input before any touch (autofill, dictation): what was there before is unknown.
    const inputBeforeTouch = () => {
      if (stepBaselineRef.current === null) stepBaselineRef.current = "unknown";
    };
    const touchEvents = ["pointerdown", "mousedown", "touchstart", "keydown", "click"] as const;
    for (const type of touchEvents) el.addEventListener(type, captureBaseline, { capture: true, passive: true });
    el.addEventListener("input", inputBeforeTouch, true);
    el.addEventListener("change", inputBeforeTouch, true);
    return () => {
      for (const type of touchEvents) el.removeEventListener(type, captureBaseline, { capture: true });
      el.removeEventListener("input", inputBeforeTouch, true);
      el.removeEventListener("change", inputBeforeTouch, true);
    };
  }, []);
  useEffect(() => {
    if (isEditingExistingListing) return;
    const el = stepsContainerRef.current;
    if (!el) return;
    const onFirstFormInput = () => {
      removeListeners();
      trackOncePerSession("ba_listing_start", "listing_start", {
        deal_type: dealTypeRef.current,
        entry_page: getEntryPage(),
      });
    };
    const removeListeners = () => {
      el.removeEventListener("input", onFirstFormInput, true);
      el.removeEventListener("change", onFirstFormInput, true);
    };
    el.addEventListener("input", onFirstFormInput, true);
    el.addEventListener("change", onFirstFormInput, true);
    return removeListeners;
  }, [isEditingExistingListing]);

  // GA4 listing_step: one event per step reached by moving forward, each step
  // once per wizard visit (going back and forth doesn't re-count). Not for
  // edits, not for the jump to step 5 on a Stripe redirect return and not for
  // the jump to the step a restored draft reopens at.
  const reportedStepsRef = useRef<Set<number>>(new Set([1]));
  const previousStepRef = useRef(currentStep);
  useEffect(() => {
    const previous = previousStepRef.current;
    previousStepRef.current = currentStep;
    const restoredTo = restoreJumpStepRef.current;
    restoreJumpStepRef.current = null;
    if (currentStep <= previous) return;
    if (restoredTo === currentStep) return;
    if (isEditingExistingListing || router.query.payment_confirmed === "true") return;
    if (reportedStepsRef.current.has(currentStep)) return;
    reportedStepsRef.current.add(currentStep);
    track("listing_step", {
      funnel_step: currentStep,
      step_name: STEP_NAMES[currentStep] ?? `step_${currentStep}`,
      deal_type: dealTypeRef.current,
    });
  }, [currentStep, isEditingExistingListing, router.query.payment_confirmed]);

  // Once the listing is published, the guest draft has served its purpose.
  useEffect(() => {
    if (isComplete && typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(GUEST_DRAFT_KEY);
      } catch {
        /* ignore */
      }
      void clearGuestImages();
    }
  }, [isComplete]);

  if (isComplete) {
    return <SuccessScreen draft={data} />;
  }

  const canSaveDraft = Boolean(user && !isLoadingFromQuery);
  const autosaveLabel =
    autosaveState === "saving"
      ? "Speichert…"
      : autosaveState === "saved"
        ? "Automatisch gespeichert"
        : autosaveState === "error"
          ? "Speichern fehlgeschlagen"
          : "";

  return (
    <WizardContext.Provider value={contextValue}>
      {/* No min-height or background here: the page shell (MainLayout's focused
          flow branch) owns the full-height gradient and centres this block
          under the header. A 100svh floor here would defeat that centring and
          make the page scrollable on every step. */}
      <div className="w-full">
        <div className="mx-auto w-full max-w-4xl px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
          <Card className="bg-white border border-neutral-200/60 shadow-[0_24px_70px_-40px_rgba(0,0,0,0.45)] rounded-3xl overflow-hidden">
            <div className="px-5 sm:px-8 py-5 sm:py-7 border-b border-neutral-200/60">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900">
                    Inserat erstellen
                  </h1>
                  <p className="mt-2 text-sm sm:text-base text-neutral-600">
                    Schritt für Schritt – klar, sicher, professionell.
                  </p>
                </div>

                <div className="shrink-0 flex items-center gap-3 sm:pt-1">
                  {autosaveLabel && (
                    <span
                      className={`hidden sm:flex items-center gap-1.5 text-xs ${
                        autosaveState === "error" ? "text-red-500" : "text-neutral-500"
                      }`}
                      aria-live="polite"
                    >
                      {autosaveState === "saving" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : autosaveState === "saved" ? (
                        <Check className="h-3.5 w-3.5 text-green-600" />
                      ) : null}
                      {autosaveLabel}
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    className="rounded-2xl h-10 px-3 sm:px-4 border-neutral-200 bg-white hover:bg-neutral-50"
                    onClick={onSaveDraft}
                    disabled={!canSaveDraft || isSavingDraft || isPublishingGarage}
                  >
                    <Save className="h-4 w-4 sm:mr-2" />
                    <span className="hidden sm:inline">{isSavingDraft ? "Speichern..." : "Entwurf speichern"}</span>
                    <span className="sr-only sm:hidden">{isSavingDraft ? "Speichern..." : "Entwurf speichern"}</span>
                  </Button>
                </div>
              </div>

              <div className="mt-5 sm:mt-6">
                <ProgressBar />
              </div>
            </div>

            <div ref={stepsContainerRef} className="px-5 sm:px-8 py-6 sm:py-8">
              {isLoadingFromQuery ? (
                <div className="text-sm text-neutral-600">Lade Entwurf...</div>
              ) : (
                <Fragment key={stepsKey}>
                  {currentStep === 1 && <Step1_VehicleData />}
                  {currentStep === 2 && <Step2_LeasingDetails />}
                  {currentStep === 3 && !isGarage && <Step3_PlanSelection />}
                  {currentStep === 4 && lostGuestPhotos && (
                    <Alert className="mb-6">
                      <ImageOff className="h-4 w-4" />
                      <AlertDescription>
                        Deine Fotos sind nur auf dem Gerät gespeichert, auf dem du sie hinzugefügt hast. Lade sie hier
                        bitte nochmals hoch.
                      </AlertDescription>
                    </Alert>
                  )}
                  {currentStep === 4 && <Step4_Images />}
                  {currentStep === 5 && <Step5_PreviewAndPay />}
                </Fragment>
              )}
            </div>
          </Card>

          <div className="mt-4 text-xs text-neutral-500">
            Tipp: Speichere zwischendurch deinen Entwurf – du kannst später jederzeit weitermachen.
          </div>
        </div>
      </div>
    </WizardContext.Provider>
  );
}