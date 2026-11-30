/**
 * Messages for a seller whose listing could not go back online from the
 * dashboard («Reaktivieren» after a pause, «Wieder verfügbar» after a sale).
 *
 * A garage listing goes back online only while the garage has an active plan
 * and a free slot. The database refuses it otherwise, with the messages
 * matched below (trigger zz_guard_listing_status_transition and
 * enforce_garage_published_listing_requirements). Anything else keeps the
 * generic message.
 */

export const REACTIVATE_GENERIC_MESSAGE = "Fehler beim Reaktivieren des Inserats.";

export const REACTIVATE_LIMIT_MESSAGE =
  "Du hast das Inserate-Limit deines Pakets erreicht. Nimm zuerst ein anderes Inserat offline (pausieren, archivieren oder als verkauft markieren) oder wähle unter «Abonnemente» ein grösseres Paket.";

export const REACTIVATE_NO_PLAN_MESSAGE =
  "Dein Garage-Paket ist nicht aktiv, deshalb kann das Inserat nicht wieder online gehen. Unter «Abonnemente» kannst du ein Paket wählen.";

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

export function reactivateListingErrorMessage(error: unknown): string {
  const text = errorText(error).toLowerCase();
  if (text.includes("listing limit reached")) return REACTIVATE_LIMIT_MESSAGE;
  if (text.includes("no active plan")) return REACTIVATE_NO_PLAN_MESSAGE;
  return REACTIVATE_GENERIC_MESSAGE;
}
