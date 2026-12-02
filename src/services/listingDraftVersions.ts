/**
 * The versions (updated_at) of each listing draft this page wrote or already
 * restored, for as long as the page is open. Server-side writers (the archive
 * sweep, the listing link) never touch a draft's data, so a draft read back in
 * one of these versions holds nothing the page doesn't have, and the page may
 * have moved on since. Free of network imports so
 * scripts/test-wizard-resume.ts can run it.
 */
type DraftVersion = { id: string; updated_at: string };

const knownVersions = new Map<string, string[]>();
const KNOWN_VERSIONS_KEPT = 50;

export function rememberDraftVersion(draft: DraftVersion): void {
  if (!draft.id || !draft.updated_at) return;
  const versions = knownVersions.get(draft.id) ?? [];
  if (!versions.includes(draft.updated_at)) versions.push(draft.updated_at);
  if (versions.length > KNOWN_VERSIONS_KEPT) versions.shift();
  knownVersions.set(draft.id, versions);
}

export function isKnownDraftVersion(draft: DraftVersion): boolean {
  return knownVersions.get(draft.id)?.includes(draft.updated_at) ?? false;
}
