/**
 * One-time login links for the emails our edge functions send.
 *
 * A plain link to a page behind the login only works in a browser that holds a
 * session, and many people open our emails in a mail app's built-in browser or
 * another browser. A login link signs them in wherever it is opened:
 *
 *   ${siteUrl}/auth/confirm?token_hash=<hashed token>&type=magiclink&next=<path>
 *
 * /auth/confirm verifies the token in the browser and continues to `next`.
 *
 * Rules:
 * - Only ever for the account's own auth email. The helper looks the account
 *   up by id and returns a login link only when the email goes to exactly that
 *   address, never to a garage contact address or anyone else.
 * - Only for confirmed accounts. Supabase Auth (since v2.198.0) treats a magic
 *   link on an unconfirmed account as the confirmation, deletes the password
 *   set at sign-up and voids the pending confirmation link. An unconfirmed
 *   account gets the plain link and keeps confirming as before.
 * - Never blocks or delays an email: on any error, or when Supabase takes
 *   longer than LOGIN_LINK_TIMEOUT_MS, it returns the plain `${siteUrl}${path}`
 *   link (the login form then continues to that path after login).
 * - generateLink sends no email itself. Supabase keeps one pending magic link /
 *   password reset token per account, so a newer login link (or reset) voids
 *   an older one; the older link then leads to the login form.
 *
 * Free of Deno and network imports so scripts/test-login-link.ts can run it.
 */

export const LOGIN_LINK_TIMEOUT_MS = 3000;

type AuthUser = { id?: string | null; email?: string | null; email_confirmed_at?: string | null } | null | undefined;

/** The part of a supabase-js service-role client this helper uses. */
export type LoginLinkAdminClient = {
  auth: {
    admin: {
      getUserById(id: string): Promise<{ data: { user: AuthUser } | null; error: unknown }>;
      generateLink(params: { type: "magiclink"; email: string }): Promise<{
        data: { properties?: { hashed_token?: string | null; verification_type?: string | null } | null } | null;
        error: unknown;
      }>;
    };
  };
};

export type LoginLinkParams = {
  admin: LoginLinkAdminClient;
  /** e.g. "https://www.buyauto.ch" (no trailing slash). */
  siteUrl: string;
  /** The account the email is about and goes to. */
  userId: string;
  /** The address the email is sent to; must be the account's auth email. */
  recipientEmail: string;
  /** Internal path to land on, e.g. "/dashboard/messages/<id>". */
  path: string;
  timeoutMs?: number;
};

/** A path on our own site: one leading slash, no "//", no backslash or control character. */
function safePath(path: string): string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !/[\\\u0000-\u001F\u007F]/.test(path)
    ? path
    : "/";
}

const normalizeEmail = (email: string | null | undefined) => (typeof email === "string" ? email.trim().toLowerCase() : "");

/** The plain link to `path`, as these emails used before. */
export function plainLink(siteUrl: string, path: string): string {
  return `${siteUrl}${safePath(path)}`;
}

/** The login link for a hashed token (exported for tests). */
export function confirmLink(siteUrl: string, hashedToken: string, path: string): string {
  return `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(hashedToken)}&type=magiclink&next=${encodeURIComponent(safePath(path))}`;
}

async function generate(params: LoginLinkParams): Promise<string | null> {
  const { admin, siteUrl, userId, recipientEmail, path } = params;
  const recipient = normalizeEmail(recipientEmail);
  if (!userId || !recipient) return null;

  const { data: userData, error: userError } = await admin.auth.admin.getUserById(userId);
  const authUser = userData?.user;
  const authEmail = authUser?.email;
  if (userError || typeof authEmail !== "string" || normalizeEmail(authEmail) !== recipient) return null;
  if (!authUser?.email_confirmed_at) return null;

  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: authEmail });
  const hashedToken = data?.properties?.hashed_token;
  const verificationType = data?.properties?.verification_type;
  if (error || typeof hashedToken !== "string" || !/^[A-Za-z0-9_-]{8,256}$/.test(hashedToken)) return null;
  if (verificationType && verificationType !== "magiclink") return null;
  return confirmLink(siteUrl, hashedToken, path);
}

/** Time a batch (the draft reminder run) may spend waiting on Supabase for login links in total. */
export const LOGIN_LINK_BATCH_BUDGET_MS = 20_000;

/**
 * Login links for a batch of emails sent one after another. After the first
 * time-out, or once the waiting adds up to budgetMs, the rest of the batch gets
 * plain links straight away: a slow Auth API delays the run by a few seconds,
 * not by a few seconds per email.
 */
export function createLoginLinkBatch(options: {
  admin: LoginLinkAdminClient;
  siteUrl: string;
  timeoutMs?: number;
  budgetMs?: number;
}): (params: { userId: string; recipientEmail: string; path: string }) => Promise<string> {
  const timeoutMs = options.timeoutMs ?? LOGIN_LINK_TIMEOUT_MS;
  const budgetMs = options.budgetMs ?? LOGIN_LINK_BATCH_BUDGET_MS;
  let spentMs = 0;
  let open = true;
  return async (params) => {
    if (!open) return plainLink(options.siteUrl, params.path);
    const started = Date.now();
    const link = await buildLoginLink({ admin: options.admin, siteUrl: options.siteUrl, timeoutMs, ...params });
    const elapsed = Date.now() - started;
    spentMs += elapsed;
    if (elapsed >= timeoutMs || spentMs >= budgetMs) {
      open = false;
      console.warn("login link: plain links for the rest of this run");
    }
    return link;
  };
}

/**
 * A one-time login link to `path` for the account `userId`, or the plain link
 * when that isn't possible within the time limit. Never throws.
 */
export async function buildLoginLink(params: LoginLinkParams): Promise<string> {
  const fallback = plainLink(params.siteUrl, params.path);
  const timeoutMs = params.timeoutMs ?? LOGIN_LINK_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const link = await Promise.race([generate(params).catch(() => null), timeout]);
    if (link === null) console.warn("login link: fell back to the plain link");
    return link ?? fallback;
  } catch {
    console.warn("login link: fell back to the plain link");
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
