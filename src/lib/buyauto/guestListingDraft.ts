/**
 * The listing wizard mirrors a guest's (not logged in) in-progress listing to
 * localStorage under this key, and restores or migrates it after sign-in.
 */
export const GUEST_LISTING_DRAFT_KEY = "buyauto:guest-listing-draft";

/** True when this browser holds a guest listing draft (the wizard only writes one with real input). */
export function hasGuestListingDraft(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(GUEST_LISTING_DRAFT_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { data?: unknown } | null;
    return Boolean(parsed && typeof parsed.data === "object" && parsed.data !== null);
  } catch {
    return false;
  }
}
