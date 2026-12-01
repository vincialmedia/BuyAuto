import { isSafeNextPath } from "@/lib/safe-next-path";

/**
 * Auth redirects in one place: where Supabase sends its email links back to,
 * and where the /auth/confirm page forwards a person after an email link.
 *
 * Supabase only returns a link to a URL on its redirect allow-list or on the
 * Site URL's own host; anything else falls back to the request's Referer or
 * the Site URL, i.e. the homepage. In production the Site URL is
 * https://buyauto.ch, so redirects we hand to Supabase use that host (Vercel
 * forwards the apex to www with path and query) and never depend on the
 * allow-list. Localhost and preview deployments use their own origin.
 */

/** The Supabase Site URL in production. */
export const AUTH_SITE_ORIGIN = "https://buyauto.ch";

const PRODUCTION_HOSTS = new Set(["buyauto.ch", "www.buyauto.ch"]);

/** Origin for auth redirects, given the origin the page runs on. */
export function authRedirectOriginFor(currentOrigin: string): string {
  try {
    const url = new URL(currentOrigin);
    return PRODUCTION_HOSTS.has(url.hostname) ? AUTH_SITE_ORIGIN : url.origin;
  } catch {
    return AUTH_SITE_ORIGIN;
  }
}

/** Origin for auth redirects in this browser (the production Site URL on buyauto.ch). */
export function getAuthRedirectOrigin(): string {
  if (typeof window === "undefined") return AUTH_SITE_ORIGIN;
  return authRedirectOriginFor(window.location.origin);
}

/** Paths behind src/middleware.ts: a link's ?code= would be lost in its redirect to /auth. */
const MIDDLEWARE_PATH = /^\/(?:dashboard|admin)(?:\/|\?|$)/;

/**
 * The URL a Supabase email (sign-up confirmation, password reset) returns to
 * for an internal path. It carries at most one query parameter: Supabase adds
 * its own (?code=…), and {{ .RedirectTo }} ends up inside our template links.
 * Paths behind the auth middleware and paths with more than one parameter go
 * through /auth?redirect=…, which signs in first and then forwards.
 */
export function authEmailRedirectUrl(path: string, currentOrigin?: string): string {
  const origin =
    currentOrigin !== undefined ? authRedirectOriginFor(currentOrigin) : getAuthRedirectOrigin();
  const target = isSafeNextPath(path) ? path.split("#")[0] : "/";
  const query = target.split("?")[1] ?? "";
  const paramCount = query.split("&").filter(Boolean).length;
  if (MIDDLEWARE_PATH.test(target) || paramCount > 1) {
    return `${origin}/auth?redirect=${encodeURIComponent(target)}`;
  }
  return `${origin}${target}`;
}

/**
 * A same-site path from a ?redirect= value, or null. Decodes once, then
 * requires one leading slash and no backslash or control character: WHATWG URL
 * parsing treats "\" like "/" and drops tab/CR/LF, so "/%09/evil.com" would
 * otherwise resolve to "//evil.com". (Moved from pages/auth.tsx unchanged.)
 */
export function safeInternalPath(raw?: string | string[] | null): string | null {
  if (!raw || Array.isArray(raw)) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return isSafeNextPath(decoded) ? decoded : null;
}

// Backslashes, C0/C1 control characters and DEL anywhere in the value.
const UNSAFE_CHARS = /[\\\u0000-\u001F\u007F-\u009F]/;

/**
 * Where an email link continues to after /auth/confirm, from its ?next=
 * value (as URLSearchParams returns it, i.e. decoded once already).
 *
 * Accepts a path, or an absolute http(s) URL on buyauto.ch, www.buyauto.ch
 * or the page's own host (localhost, previews): Supabase's {{ .RedirectTo }}
 * is a full URL, html/template-escaped inside our template's href. The result
 * is path + query only. A value that is still percent-encoded is decoded at
 * most once more. /auth?redirect=X is unwrapped to X exactly as the /auth page
 * would read it. Returns null for anything else and for "/", so the caller
 * uses its fallback.
 */
export function resolveAuthNext(raw: unknown, currentOrigin: string): string | null {
  if (typeof raw !== "string" || raw === "") return null;

  let current: URL;
  try {
    current = new URL(currentOrigin);
  } catch {
    return null;
  }

  let value = raw;
  // A double-encoded absolute URL ("https%3A%2F%2F…"): one more decode, never two.
  if (/^https?%3a/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  if (UNSAFE_CHARS.test(value)) return null;

  let url: URL;
  if (/^https?:\/\//i.test(value)) {
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    const allowedHosts = new Set([...PRODUCTION_HOSTS, current.host]);
    if (url.username || url.password || !allowedHosts.has(url.host)) return null;
  } else {
    // A path: safeInternalPath decodes at most once ("%2Fdashboard" from a
    // double-encoded link) and rejects "//", backslashes and control chars.
    const path = safeInternalPath(value);
    if (!path || UNSAFE_CHARS.test(path)) return null;
    try {
      url = new URL(path, current.origin);
    } catch {
      return null;
    }
    if (url.origin !== current.origin) return null;
  }

  let target = `${url.pathname}${url.search}`;

  // Signed in by the link already: skip the /auth hop it was wrapped in.
  if (url.pathname === "/auth" && url.searchParams.has("redirect")) {
    const inner = safeInternalPath(url.searchParams.get("redirect"));
    if (!inner || UNSAFE_CHARS.test(inner)) return null;
    let innerUrl: URL;
    try {
      innerUrl = new URL(inner, current.origin);
    } catch {
      return null;
    }
    if (innerUrl.origin !== current.origin) return null;
    target = `${innerUrl.pathname}${innerUrl.search}`;
  }

  if (!isSafeNextPath(target) || UNSAFE_CHARS.test(target)) return null;
  if (target === "/" || /^\/auth\/confirm(?:[/?]|$)/.test(target)) return null;
  return target;
}

/** Where an email link goes when ?next= is missing, invalid or just "/". */
export function fallbackAuthNext(hasGuestDraft: boolean): string {
  return hasGuestDraft ? "/inserat-erstellen" : "/dashboard";
}

/** The «Neues Passwort» view on /auth. */
export const RECOVERY_PATH = "/auth?type=recovery";

/** ?notice= values that make /auth explain why the email link didn't sign the person in. */
export const EXPIRED_LINK_NOTICE = "link-expired";
export const EXPIRED_RESET_LINK_NOTICE = "reset-link-expired";

/** /auth with a note that the email link expired or was used; continues to `next` after login. */
export function expiredLinkLoginPath(
  next: string,
  notice: typeof EXPIRED_LINK_NOTICE | typeof EXPIRED_RESET_LINK_NOTICE = EXPIRED_LINK_NOTICE
): string {
  return `/auth?redirect=${encodeURIComponent(next)}&notice=${notice}`;
}
