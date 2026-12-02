/**
 * Checks for where an email link continues after /auth/confirm, and for the
 * auth redirects we hand to Supabase: `npx tsx scripts/test-auth-next.ts`.
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";
import {
  authEmailRedirectUrl,
  authRedirectOriginFor,
  expiredLinkLoginPath,
  fallbackAuthNext,
  resolveAuthNext,
  safeInternalPath,
} from "../src/lib/buyauto/authRedirect";

const WWW = "https://www.buyauto.ch";
const PREVIEW = "https://buyauto-git-branch-team.vercel.app";
const LOCAL = "http://localhost:3000";

/** html/template's urlescaper for a value inside an href query (Go's url.go): unreserved bytes stay, the rest becomes lowercase %xx. */
function goQueryEscape(value: string): string {
  return Array.from(new TextEncoder().encode(value))
    .map((b) => {
      const c = String.fromCharCode(b);
      return /[A-Za-z0-9\-._~]/.test(c) ? c : `%${b.toString(16).padStart(2, "0")}`;
    })
    .join("");
}

/** ?next= as the confirm page reads it from a link. */
const nextFromLink = (query: string) => new URL(`${WWW}/auth/confirm?token_hash=abc&type=email&${query}`).searchParams.get("next");

// Paths.
assert.equal(resolveAuthNext("/dashboard/messages/1f2e", WWW), "/dashboard/messages/1f2e");
assert.equal(resolveAuthNext("/inserat-erstellen?draft=abc", WWW), "/inserat-erstellen?draft=abc");
assert.equal(resolveAuthNext("/dashboard#section", WWW), "/dashboard");

// Absolute URLs on the apex and on www (Supabase's {{ .RedirectTo }}), reduced to path + query.
assert.equal(resolveAuthNext("https://buyauto.ch/inserat-erstellen", WWW), "/inserat-erstellen");
assert.equal(resolveAuthNext("https://www.buyauto.ch/dashboard/messages", WWW), "/dashboard/messages");
assert.equal(resolveAuthNext("https://buyauto.ch/dashboard?tab=a#frag", WWW), "/dashboard?tab=a");
assert.equal(resolveAuthNext("https://buyauto.ch:443/inserat-erstellen", WWW), "/inserat-erstellen");

// The template link as html/template renders it (href query context), read back by the browser.
const guestMessageRedirect = "https://buyauto.ch/auth?redirect=%2Fdashboard%2Fmessages";
assert.equal(
  goQueryEscape(guestMessageRedirect),
  "https%3a%2f%2fbuyauto.ch%2fauth%3fredirect%3d%252Fdashboard%252Fmessages",
);
assert.equal(resolveAuthNext(nextFromLink(`next=${goQueryEscape(guestMessageRedirect)}`), WWW), "/dashboard/messages");
assert.equal(
  resolveAuthNext(nextFromLink(`next=${goQueryEscape("https://buyauto.ch/inserat-erstellen")}`), WWW),
  "/inserat-erstellen",
);
// …and if the URL were inserted unescaped instead (text/template): still the same target.
assert.equal(resolveAuthNext(nextFromLink(`next=${guestMessageRedirect}`), WWW), "/dashboard/messages");
assert.equal(resolveAuthNext(nextFromLink("next=https://buyauto.ch/inserat-erstellen"), WWW), "/inserat-erstellen");

// Encoded once (our edge functions) and double-encoded: decoded at most once more.
assert.equal(resolveAuthNext(nextFromLink("next=%2Fdashboard%2Fmessages%2F1f2e"), WWW), "/dashboard/messages/1f2e");
assert.equal(resolveAuthNext(nextFromLink("next=%252Fdashboard%252Fmessages"), WWW), "/dashboard/messages");
assert.equal(resolveAuthNext(nextFromLink("next=https%253A%252F%252Fbuyauto.ch%252Fdashboard"), WWW), "/dashboard");
assert.equal(resolveAuthNext(nextFromLink("next=%25252Fdashboard"), WWW), null);
assert.equal(resolveAuthNext(nextFromLink("next=https%25253A%25252F%25252Fbuyauto.ch%25252Fdashboard"), WWW), null);

// /auth?redirect=X continues straight to X, read the way /auth reads it.
assert.equal(resolveAuthNext("/auth?redirect=%2Fdashboard%2Fmessages", WWW), "/dashboard/messages");
assert.equal(resolveAuthNext("https://buyauto.ch/auth?redirect=%2Fdashboard%3Ftab%3Da", WWW), "/dashboard?tab=a");
assert.equal(resolveAuthNext("/auth?type=recovery", WWW), "/auth?type=recovery");
for (const inner of ["//evil.test", "%2F%2Fevil.test", "https://evil.test", "/%5Cevil.test", "/%09/evil.test", ""]) {
  assert.equal(resolveAuthNext(`/auth?redirect=${encodeURIComponent(inner)}`, WWW), null, inner);
}

// Previews and localhost: their own host is accepted, other hosts are not.
assert.equal(resolveAuthNext(`${PREVIEW}/dashboard`, PREVIEW), "/dashboard");
assert.equal(resolveAuthNext("https://buyauto.ch/dashboard", PREVIEW), "/dashboard");
assert.equal(resolveAuthNext("https://other-team.vercel.app/dashboard", PREVIEW), null);
assert.equal(resolveAuthNext(`${PREVIEW}/dashboard`, WWW), null);
assert.equal(resolveAuthNext(`${LOCAL}/inserat-erstellen`, LOCAL), "/inserat-erstellen");
assert.equal(resolveAuthNext("http://localhost:4000/inserat-erstellen", LOCAL), null);

// Everything that could leave the site, or isn't a target at all.
for (const value of [
  "//evil.test",
  "//evil.test/path",
  "https://evil.test/dashboard",
  "https://buyauto.ch.evil.test/dashboard",
  "https://evilbuyauto.ch/dashboard",
  "https://buyauto.ch@evil.test/dashboard",
  "https://user:pw@buyauto.ch/dashboard",
  "https://buyauto.ch:8443/dashboard",
  "https://buyauto.ch//evil.test",
  "https:/evil.test",
  "ftp://buyauto.ch/dashboard",
  "/\\evil.test",
  "/\\\\evil.test",
  "https://buyauto.ch\\@evil.test",
  "%2F%5Cevil.test",
  "%2F%2Fevil.test",
  "/\t/evil.test",
  "/\n/evil.test",
  "/\r/evil.test",
  "/%09/evil.test",
  "/%0a/evil.test",
  "/\u0000dashboard",
  "/\u007f/dashboard",
  "/\u0085/dashboard",
  "https://buyauto.ch/\tdashboard",
  "javascript:alert(1)",
  "data:text/html,hi",
  "evil.test",
  "dashboard",
  " /dashboard",
  "/auth/confirm?token_hash=abc&type=email",
  "https://buyauto.ch/auth/confirm?token_hash=abc",
]) {
  assert.equal(resolveAuthNext(value, WWW), null, JSON.stringify(value));
}

// Missing, empty or just "/": the caller falls back.
for (const value of [undefined, null, "", "/", "https://buyauto.ch", "https://www.buyauto.ch/", 42, {}, ["/dashboard"]]) {
  assert.equal(resolveAuthNext(value, WWW), null, JSON.stringify(value));
}
assert.equal(resolveAuthNext(nextFromLink("type=email"), WWW), null);
assert.equal(resolveAuthNext("/dashboard", "not a url"), null);
assert.equal(fallbackAuthNext(true), "/inserat-erstellen");
assert.equal(fallbackAuthNext(false), "/dashboard");

// The note link back to /auth: /auth reads its redirect back unchanged.
const expired = new URL(expiredLinkLoginPath("/dashboard/messages/1f2e?x=1"), WWW);
assert.equal(expired.pathname, "/auth");
assert.equal(expired.searchParams.get("notice"), "link-expired");
assert.equal(safeInternalPath(expired.searchParams.get("redirect")), "/dashboard/messages/1f2e?x=1");
const expiredReset = new URL(expiredLinkLoginPath("/dashboard", "reset-link-expired"), WWW);
assert.equal(expiredReset.searchParams.get("notice"), "reset-link-expired");
assert.equal(safeInternalPath(expiredReset.searchParams.get("redirect")), "/dashboard");

// safeInternalPath keeps its behaviour from pages/auth.tsx.
assert.equal(safeInternalPath("/dashboard"), "/dashboard");
assert.equal(safeInternalPath("%2Fdashboard%2Fmessages"), "/dashboard/messages");
assert.equal(safeInternalPath("/a%E0%A4%A"), "/a%E0%A4%A");
for (const value of [undefined, null, "", ["/dashboard"], "//evil.test", "/\\evil.test", "%2F%2Fevil.test", "/%09/evil.test", "https://buyauto.ch/x"]) {
  assert.equal(safeInternalPath(value as string | string[] | null | undefined), null, JSON.stringify(value));
}

// Redirect origin: the Supabase Site URL in production, the page's own origin elsewhere.
assert.equal(authRedirectOriginFor(WWW), "https://buyauto.ch");
assert.equal(authRedirectOriginFor("https://buyauto.ch"), "https://buyauto.ch");
assert.equal(authRedirectOriginFor(PREVIEW), PREVIEW);
assert.equal(authRedirectOriginFor(LOCAL), LOCAL);
assert.equal(authRedirectOriginFor("not a url"), "https://buyauto.ch");

// Redirects handed to Supabase: production host, at most one query parameter.
const redirects: Array<[string, string, string]> = [
  ["/inserat-erstellen", WWW, "https://buyauto.ch/inserat-erstellen"],
  ["/auth?type=recovery", WWW, "https://buyauto.ch/auth?type=recovery"],
  ["/auth?reset=true", WWW, "https://buyauto.ch/auth?reset=true"],
  ["/eintauschwert-rechner?src=calc", WWW, "https://buyauto.ch/eintauschwert-rechner?src=calc"],
  ["/dashboard/messages", WWW, "https://buyauto.ch/auth?redirect=%2Fdashboard%2Fmessages"],
  ["/admin", WWW, "https://buyauto.ch/auth?redirect=%2Fadmin"],
  ["/suche?a=1&b=2", WWW, "https://buyauto.ch/auth?redirect=%2Fsuche%3Fa%3D1%26b%3D2"],
  ["//evil.test", WWW, "https://buyauto.ch/"],
  ["/inserat-erstellen", PREVIEW, `${PREVIEW}/inserat-erstellen`],
  ["/inserat-erstellen", LOCAL, `${LOCAL}/inserat-erstellen`],
];
for (const [path, origin, expected] of redirects) {
  const url = authEmailRedirectUrl(path, origin);
  assert.equal(url, expected, path);
  assert.ok([...new URL(url).searchParams.keys()].length <= 1, `one query parameter at most: ${url}`);
  // The confirm page (on the same deployment) sends the person to the place the redirect names.
  const back = resolveAuthNext(nextFromLink(`next=${goQueryEscape(url)}`), origin);
  assert.equal(back, path === "//evil.test" ? null : path, `round trip ${path}`);
}

console.log("test-auth-next: all checks passed");
