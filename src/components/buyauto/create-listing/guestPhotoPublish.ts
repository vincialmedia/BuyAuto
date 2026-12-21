/**
 * Guest photos on the way into a published listing (Step 5's garage publish).
 * Free of React and network imports so scripts/test-wizard-guest-photos.ts can
 * run it.
 *
 * A guest's photos are blob: previews of files held in the browser (Step 4).
 * They become storage URLs only when Step 5 uploads the files after the
 * sign-in. A preview must never be dropped on the way: the listing would go
 * live without that photo.
 */

/** A photo that is still the preview of a file in the browser. */
export const isGuestPreviewUrl = (url: unknown): url is string => typeof url === "string" && url.startsWith("blob:");

/** The upload did not go through. Nothing was saved, the photos are still in the wizard. */
export const GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE =
  "Deine Fotos konnten nicht hochgeladen werden. Dein Inserat wurde noch nicht veröffentlicht. Bitte versuche es erneut.";

/** A photo is missing: the list is empty, or the upload returned a different number of photos than it shows. Only Step 4 can fix that. */
export const GUEST_PHOTOS_MISSING_MESSAGE =
  "Für dein Inserat fehlen Fotos. Gehe zurück zum Schritt «Fotos» und lade sie nochmals hoch. Dein Inserat wurde noch nicht veröffentlicht.";

/** A photo in the list is a preview whose file this tab does not hold (it stayed in another browser). */
export const GUEST_PHOTOS_NOT_HELD_MESSAGE =
  "Für dein Inserat fehlen Fotos. Gehe zurück zum Schritt «Fotos», entferne Fotos ohne Vorschau und lade sie nochmals hoch. Dein Inserat wurde noch nicht veröffentlicht.";

type RefusalReason = "upload_failed" | "photos_missing" | "previews_not_held";

export type PublishPhotos = { ok: true; images: string[] } | { ok: false; reason: RefusalReason; message: string };

const photoList = (images: unknown): string[] =>
  Array.isArray(images) ? images.filter((url): url is string => typeof url === "string") : [];

const MESSAGES: Record<RefusalReason, string> = {
  upload_failed: GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE,
  photos_missing: GUEST_PHOTOS_MISSING_MESSAGE,
  previews_not_held: GUEST_PHOTOS_NOT_HELD_MESSAGE,
};

const refused = (reason: RefusalReason): PublishPhotos => ({ ok: false, reason, message: MESSAGES[reason] });

/**
 * The photo list a publish saves, with the previews uploaded first. Resolves
 * to the wizard's list with every preview replaced in place by its upload, so
 * order and Titelbild keep their meaning, or to the reason the publish must
 * stop before anything is saved:
 * - a preview whose file this tab does not hold (it cannot be uploaded; the
 *   upload is not started),
 * - an upload that fails,
 * - an upload that returns a different number of photos than the wizard shows,
 * - no photo at all.
 */
export async function resolvePublishPhotos(params: {
  /** The wizard's photo list as the click saw it (data.images). */
  images: unknown;
  /** The preview URLs of the files this tab holds (guestImageFiles). */
  heldPreviews: readonly string[];
  /** False for a listing that is already published: that click saves and publishes nothing. */
  requirePhotos: boolean;
  /** Uploads the held files and returns the list with each preview replaced by its upload (uploadPendingGuestImages). */
  upload: () => Promise<readonly unknown[] | null>;
}): Promise<PublishPhotos> {
  const wanted = photoList(params.images);
  const previews = wanted.filter(isGuestPreviewUrl);

  if (previews.length === 0) {
    if (wanted.length === 0 && params.requirePhotos) return refused("photos_missing");
    return { ok: true, images: wanted };
  }

  const held = new Set(params.heldPreviews);
  if (previews.some((url) => !held.has(url))) return refused("previews_not_held");

  let uploaded: readonly unknown[] | null;
  try {
    uploaded = await params.upload();
  } catch {
    return refused("upload_failed");
  }

  const saved = photoList(uploaded).filter((url) => !isGuestPreviewUrl(url));
  if (saved.length !== wanted.length) return refused("photos_missing");
  return { ok: true, images: saved };
}
