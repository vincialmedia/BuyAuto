/**
 * Guest photos on the way into a garage's published listing
 * (create-listing/guestPhotoPublish.ts, its use in Step5_PreviewAndPay.tsx and
 * the garage draft restore and publish lock in ListingWizard.tsx):
 * `npx tsx scripts/test-wizard-guest-photos.ts`. Exits non-zero on the first failure.
 *
 * The checks on the two components read their source, as scripts/test-entities.ts
 * does: neither can be loaded outside a browser. They come first and the helper
 * is loaded after them, so a checkout without the fix stops at the check that
 * names the bug.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const CREATE_LISTING = path.join(__dirname, "..", "src", "components", "buyauto", "create-listing");
// The source without its comment lines, so a line kept only in a comment does not count.
const source = (file: string) => fs.readFileSync(path.join(CREATE_LISTING, file), "utf8").replace(/^[ \t]*\/\/.*$/gm, "");

async function main() {
  // Step 5's garage publish: from its first line to the next handler.
  const step5 = source("Step5_PreviewAndPay.tsx");
  const wizard = source("ListingWizard.tsx");
  const start = step5.search(/const (publishGarageListing|handleGaragePublish) = async \(\) => \{/);
  const end = step5.indexOf("const handlePaymentSuccess", start);
  assert.ok(start > 0 && end > start, "the garage publish is found in Step 5");
  const garagePublish = step5.slice(start, end);

  // The photos are uploaded before the listing is saved for the first time.
  const firstUpload = garagePublish.indexOf("uploadPendingGuestImages");
  const firstSave = garagePublish.indexOf("createOrUpdateListing(");
  assert.ok(firstSave > 0, "the garage publish saves the listing");
  assert.ok(firstUpload > 0 && firstUpload < firstSave, "the garage publish uploads guest photos before its first save");

  // The upload runs through resolvePublishPhotos, and a refusal ends the click
  // before any save, with the message in the red box and in a toast.
  const refusal = garagePublish.match(
    /const photos = await resolvePublishPhotos\(\{\s+images: data\.images,\s+heldPreviews: guestImageFiles\.map\(\(p\) => p\.url\),\s+requirePhotos: listingStatus !== "published",\s+upload: uploadPendingGuestImages,\s+\}\);\s+if \(photos\.ok === false\) \{([\s\S]*?)\n {4}\}/
  );
  assert.ok(refusal && (refusal.index ?? -1) < firstSave, "a failed upload or a missing photo is decided before the first save");
  assert.match(refusal[1], /setGaragePublishError\(\{ message: (t\()?photos\.message\)? \}\);/, "the refusal is shown in the red box");
  assert.match(
    refusal[1],
    /toast\(\{\s*title: (t\()?"Veröffentlichen fehlgeschlagen"\)?,\s*description: (t\()?photos\.message\)?,\s*variant: "destructive",?\s*\}\);/,
    "the refusal is shown as a toast"
  );
  assert.match(refusal[1], /\breturn;\s*$/, "the refusal ends the publish: nothing is saved and nothing goes live");

  // Both saves (the insert, and the update before publishing) send the uploaded
  // list: a payload built from the click's own data has no photos.
  assert.ok(garagePublish.includes("const publishImages = photos.images;"), "the saves use the list the upload returned");
  assert.match(
    garagePublish,
    /const buildPublishPayload = \(\): ListingUpdatePayload => \(\{\s+\.\.\.buildListingPayloadFromWizard\(\),\s+images: publishImages,\s+\}\);/,
    "the publish payload carries the uploaded photos"
  );
  const saves = garagePublish.match(/createOrUpdateListing\(/g) ?? [];
  const savesWithPhotos =
    garagePublish.match(/createOrUpdateListing\((buildPublishPayload\(\)|\{ \.\.\.buildPublishPayload\(\), id: listingIdToUse \}), user\)/g) ?? [];
  assert.equal(saves.length, 2, "the garage publish saves the listing twice");
  assert.equal(savesWithPhotos.length, saves.length, "every save of the garage publish sends the uploaded photos");

  // One publish at a time, from the click on (the upload runs before the first save).
  assert.match(
    garagePublish,
    /const handleGaragePublish = async \(\) => \{\s+if \(!user \|\| garagePublishRunningRef\.current\) return;\s+garagePublishRunningRef\.current = true;\s+setGaragePublishError\(null\);\s+setIsPublishingGarage\(true\);\s+try \{\s+await publishGarageListing\(\);\s+\} finally \{\s+garagePublishRunningRef\.current = false;\s+setIsPublishingGarage\(false\);\s+\}\s+\};/,
    "a second click is ignored while a publish runs"
  );
  assert.ok(
    /onClick=\{handleGaragePublish\}\s+disabled=\{isPublishingGarage\}/.test(step5),
    "the button runs the locked handler and is disabled while it runs"
  );
  // Its definition and the call in the locked handler: nothing else starts one.
  assert.equal((step5.match(/\bpublishGarageListing\b/g) ?? []).length, 2, "only the locked handler starts a garage publish");
  assert.equal(
    (step5.match(/setIsPublishingGarage\(/g) ?? []).length,
    (garagePublish.match(/setIsPublishingGarage\(/g) ?? []).length,
    "only the garage publish sets the busy state"
  );

  // The private publish is not touched: no garage lock, no photo check.
  const privateStart = step5.indexOf("const handlePreparePayment = async () => {");
  const privateEnd = step5.indexOf("const publishGarageListing = async () => {", privateStart);
  assert.ok(privateStart > 0 && privateEnd > privateStart, "the private publish is found in Step 5");
  const privatePublish = step5.slice(privateStart, privateEnd);
  for (const garageOnly of ["garagePublishRunningRef", "isPublishingGarage", "resolvePublishPhotos"]) {
    assert.ok(!privatePublish.includes(garageOnly), `the private publish does not use ${garageOnly}`);
  }

  // The lock and the busy state are the wizard's, not Step 5's: a Step 5 that
  // unmounts during the upload and is mounted again cannot start a second publish.
  assert.ok(wizard.includes("const garagePublishRunningRef = useRef(false);"), "the lock is the wizard's ref");
  assert.ok(
    wizard.includes("const [isPublishingGarage, setIsPublishingGarage] = useState(false);"),
    "the busy state is the wizard's"
  );
  assert.match(
    wizard,
    /jumpToStep,\s+garagePublishRunningRef,\s+isPublishingGarage,\s+setIsPublishingGarage,\s+\}\),\s+\[[^\]]*\bjumpToStep,\s+isPublishingGarage,\s+\]/,
    "the wizard hands the lock and the busy state to its steps, and Step 5 re-renders when the busy state changes"
  );
  assert.match(
    step5,
    /const \{[^}]*\bgaragePublishRunningRef,\s+isPublishingGarage,\s+setIsPublishingGarage,\s+\} = useWizard\(\);/,
    "Step 5 takes the lock and the busy state from the wizard"
  );
  assert.ok(!/const garagePublishRunningRef = useRef/.test(step5), "Step 5 keeps no lock of its own");
  assert.ok(!/\[isPublishingGarage, setIsPublishingGarage\] = useState/.test(step5), "Step 5 keeps no busy state of its own");
  assert.equal((step5.match(/garagePublishRunningRef\.current = /g) ?? []).length, 2, "only the click handler takes and releases the lock");
  assert.equal((wizard.match(/garagePublishRunningRef\.current = /g) ?? []).length, 0, "the wizard never sets the lock itself");

  // While a garage publish runs, the seller stays on Step 5 and saves no draft.
  // From Step 5 every jump goes back, so the check comes before any of them.
  assert.match(
    wizard,
    /const jumpToStep = useCallback\(\s+async \(step: number\) => \{\s+if \(step === currentStep \|\| garagePublishRunningRef\.current\) return;/,
    "the progress bar does not leave Step 5 while a garage publish runs"
  );
  const progressBar = source("ProgressBar.tsx");
  assert.match(progressBar, /const \{(?:[^}]*,)?\s*isPublishingGarage \} = useWizard\(\);/, "the progress bar reads the busy state under its own name");
  assert.ok(
    progressBar.includes("const canJump = isCompleted && !isPublishingGarage;") && progressBar.includes("disabled={!canJump}"),
    "the progress bar's steps are disabled while a garage publish runs"
  );
  assert.match(
    wizard,
    /const prevStep = useCallback\(\(\) => \{\s+if \(garagePublishRunningRef\.current\) return;/,
    "no step back while a garage publish runs"
  );
  assert.ok(
    /onClick=\{prevStep\} disabled=\{isPublishingGarage\}/.test(step5),
    "«Zurück» is disabled while a garage publish runs"
  );
  assert.match(
    wizard,
    /onClick=\{onSaveDraft\}\s+disabled=\{!canSaveDraft \|\| isSavingDraft \|\| isPublishingGarage\}/,
    "«Entwurf speichern» is disabled while a garage publish runs"
  );

  // The garage's draft restore rebuilds guest photos and reports the lost ones.
  const held = wizard.indexOf("setDraftIdSynced(draft.id);");
  const garageRestore = wizard.slice(wizard.indexOf("if (isGarage) {", held), wizard.indexOf("} else {", held));
  assert.ok(held > 0 && garageRestore.length > 0, "the garage draft restore is found in the wizard");
  assert.ok(
    garageRestore.includes("rehydrateGuestImagesInData(") && garageRestore.includes("setGuestImageFiles(pairs);"),
    "a garage draft's guest photos are rebuilt from this browser"
  );
  assert.match(garageRestore, /resumeAt\([^;]*, lostPhotos\);/, "photos that stayed in another browser send the garage to the photo step");
  assert.match(
    garageRestore,
    /rehydrateGuestImagesInData\(\s*rest as Partial<ListingData>,\s*guestImageFilesRef\.current\s*\);/,
    "the draft without its row id and status is rebuilt, with the files this tab holds"
  );
  assert.ok(
    garageRestore.includes("setData((prev) => ({ ...prev, ...(hydrated as any), ...WITHOUT_ROW, status: undefined }));"),
    "the wizard gets the rebuilt photos and no row id or status"
  );

  const {
    GUEST_PHOTOS_MISSING_MESSAGE,
    GUEST_PHOTOS_NOT_HELD_MESSAGE,
    GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE,
    isGuestPreviewUrl,
    resolvePublishPhotos,
  } = await import("../src/components/buyauto/create-listing/guestPhotoPublish");

  const STORED = "https://example.supabase.co/storage/v1/object/public/listing-images/u1/1_a_large.webp";
  const A = "blob:https://www.buyauto.ch/aaaa";
  const B = "blob:https://www.buyauto.ch/bbbb";
  const UP_A = "https://example.supabase.co/storage/v1/object/public/listing-images/u1/2_a_large.webp";
  const UP_B = "https://example.supabase.co/storage/v1/object/public/listing-images/u1/3_b_large.webp";

  assert.equal(isGuestPreviewUrl(A), true);
  assert.equal(isGuestPreviewUrl(STORED), false);
  assert.equal(isGuestPreviewUrl(undefined), false);

  // One publish click: what it resolves to and how often the upload ran.
  // `uploadResult` is what the upload returns; an Error makes it fail.
  const publish = async (
    images: unknown,
    heldPreviews: string[],
    uploadResult: unknown[] | null | Error = new Error("the upload must not run"),
    requirePhotos = true
  ) => {
    let uploads = 0;
    const result = await resolvePublishPhotos({
      images,
      heldPreviews,
      requirePhotos,
      upload: async () => {
        uploads += 1;
        if (uploadResult instanceof Error) throw uploadResult;
        return uploadResult;
      },
    });
    return { result, uploads };
  };
  const missing = { ok: false, reason: "photos_missing", message: GUEST_PHOTOS_MISSING_MESSAGE };
  const notHeld = { ok: false, reason: "previews_not_held", message: GUEST_PHOTOS_NOT_HELD_MESSAGE };
  const uploadFailed = { ok: false, reason: "upload_failed", message: GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE };

  // No guest photos (a garage signed in from the start, an edit): the list
  // goes out as it is and nothing is uploaded.
  assert.deepEqual(await publish([STORED], []), { result: { ok: true, images: [STORED] }, uploads: 0 });
  // The file of a photo the seller removed again is no preview to publish.
  assert.deepEqual(await publish([STORED], [A]), { result: { ok: true, images: [STORED] }, uploads: 0 });
  // Anything that is not a URL is left out, as the payload does.
  assert.deepEqual(await publish([STORED, null, 7], []), { result: { ok: true, images: [STORED] }, uploads: 0 });

  // A guest who signed in at Step 5 with a garage account.
  assert.deepEqual(
    await publish([A, B], [A, B], [UP_A, UP_B]),
    { result: { ok: true, images: [UP_A, UP_B] }, uploads: 1 },
    "guest previews are published as their uploads"
  );
  // More photos added after the sign-in: order and Titelbild position follow the photo list.
  assert.deepEqual(await publish([B, STORED, A], [A, B], [UP_B, STORED, UP_A]), {
    result: { ok: true, images: [UP_B, STORED, UP_A] },
    uploads: 1,
  });

  // The upload fails: the publish stops, the seller gets the message.
  assert.deepEqual(
    await publish([A, B], [A, B], new Error("storage is down")),
    { result: uploadFailed, uploads: 1 },
    "a failed upload stops the publish"
  );

  // A preview whose file this tab does not hold (a draft reopened in another
  // browser): nothing is uploaded and nothing is published, and the seller
  // is told to remove the photos without a preview.
  assert.deepEqual(await publish([A, B], []), { result: notHeld, uploads: 0 });
  assert.deepEqual(await publish([STORED, A, B], [B]), { result: notHeld, uploads: 0 });

  // Never live without a photo the seller added: an upload that dropped a preview,
  assert.deepEqual(await publish([A, B], [A, B], [UP_A]), { result: missing, uploads: 1 });
  // one that left a preview in the list,
  assert.deepEqual(await publish([A, B], [A, B], [UP_A, B]), { result: missing, uploads: 1 });
  // one that uploaded nothing,
  assert.deepEqual(await publish([A, B], [A, B], null), { result: missing, uploads: 1 });
  // and one that lost or added a stored photo: the whole list is counted.
  assert.deepEqual(
    await publish([STORED, A], [A], [UP_A]),
    { result: missing, uploads: 1 },
    "an upload that lost a stored photo is refused as missing"
  );
  assert.deepEqual(
    await publish([A], [A], [UP_A, STORED]),
    { result: missing, uploads: 1 },
    "an upload that added a stored photo is refused as missing"
  );

  // A listing without any photo is not published. One that is already
  // published only gets its confirmation: that click saves nothing.
  assert.deepEqual(await publish([], []), { result: missing, uploads: 0 });
  assert.deepEqual(await publish(undefined, []), { result: missing, uploads: 0 });
  assert.deepEqual(await publish([], [], new Error("the upload must not run"), false), {
    result: { ok: true, images: [] },
    uploads: 0,
  });

  // A blob: URL never reaches the row.
  for (const { result } of [
    await publish([A, STORED], [A], [UP_A, STORED]),
    await publish([STORED], []),
    await publish([A], [A], [UP_A], false),
  ]) {
    assert.ok(result.ok === true && !result.images.some(isGuestPreviewUrl));
  }

  // The seller's messages: du, "ss", no promise.
  const messages = [GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE, GUEST_PHOTOS_MISSING_MESSAGE, GUEST_PHOTOS_NOT_HELD_MESSAGE];
  for (const message of messages) {
    assert.ok(message.length > 0);
    assert.ok(!message.includes("ß"), message);
    assert.ok(!/\bSie\b|\bIhr\b|\bIhre[mnrs]?\b|\bIhnen\b/.test(message), message);
    assert.ok(/\b(dein|deine|du)\b/i.test(message), message);
    assert.ok(!/garantiert|immer|sicher|sofort/i.test(message), message);
    assert.ok(message.includes("noch nicht veröffentlicht"), "the seller reads that the listing is not live");
  }
  assert.equal(new Set(messages).size, messages.length, "each refusal has its own message");
  // Only a preview without its file asks the seller to remove photos.
  assert.ok(!GUEST_PHOTOS_MISSING_MESSAGE.includes("entferne"), "an empty list does not ask the seller to remove photos");
  assert.equal(
    GUEST_PHOTOS_UPLOAD_FAILED_MESSAGE,
    "Deine Fotos konnten nicht hochgeladen werden. Dein Inserat wurde noch nicht veröffentlicht. Bitte versuche es erneut."
  );
  assert.equal(
    GUEST_PHOTOS_MISSING_MESSAGE,
    "Für dein Inserat fehlen Fotos. Gehe zurück zum Schritt «Fotos» und lade sie nochmals hoch. Dein Inserat wurde noch nicht veröffentlicht."
  );
  assert.equal(
    GUEST_PHOTOS_NOT_HELD_MESSAGE,
    "Für dein Inserat fehlen Fotos. Gehe zurück zum Schritt «Fotos», entferne Fotos ohne Vorschau und lade sie nochmals hoch. Dein Inserat wurde noch nicht veröffentlicht."
  );

  console.log("test-wizard-guest-photos: all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
