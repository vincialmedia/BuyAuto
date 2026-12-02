/**
 * Content of the welcome email, free of Deno and network code so that
 * scripts/test-login-link.ts can render it for every signup source.
 */

// Links point at their final URL, so a click lands without a redirect:
// vercel.json 308s the apex to www, and trailingSlash is off.
export const SITE_URL = "https://www.buyauto.ch";

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export type SignupSource = "listing_wizard" | "listing_message";

type Metadata = Record<string, unknown> | null | undefined;

/**
 * The auth.users row (as the confirmation trigger sends it: raw_app_meta_data,
 * raw_user_meta_data) or an admin API user (app_metadata, user_metadata).
 */
export type WelcomeUserRecord = {
  raw_app_meta_data?: Metadata;
  raw_user_meta_data?: Metadata;
  app_metadata?: Metadata;
  user_metadata?: Metadata;
};

/**
 * Where the account was created. App metadata first: only the server writes
 * it (the guest message flow stores "listing_message" there). The listing
 * wizard's sign-up stores "listing_wizard" in the user metadata.
 */
export function readSignupSource(record: WelcomeUserRecord | null | undefined): SignupSource | null {
  for (const meta of [record?.raw_app_meta_data, record?.app_metadata, record?.raw_user_meta_data, record?.user_metadata]) {
    const value = meta && typeof meta === "object" ? (meta as Record<string, unknown>).signup_source : undefined;
    if (value === "listing_wizard" || value === "listing_message") return value;
  }
  return null;
}

/** The welcome email's button: where the person most likely wants to continue. */
export function welcomeButton(source: SignupSource | null): { label: string; path: string } {
  if (source === "listing_wizard") return { label: "Inserat fertigstellen", path: "/inserat-erstellen" };
  if (source === "listing_message") return { label: "Zu deinen Nachrichten", path: "/dashboard/messages" };
  return { label: "Zum Dashboard", path: "/dashboard" };
}

export function buildUserEmail(params: { name: string; buttonLabel: string; buttonUrl: string }): {
  subject: string;
  html: string;
} {
  return {
    subject: "Willkommen bei BuyAuto – E-Mail bestätigt",
    html: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif; line-height: 1.6; color: #111827; background: #ffffff; }
    .container { max-width: 640px; margin: 0 auto; padding: 24px; }
    .header { text-align: center; padding-bottom: 18px; border-bottom: 1px solid #e5e7eb; }
    .content { padding: 22px 0; }
    .h1 { font-size: 22px; font-weight: 800; margin: 0 0 14px 0; color: #111827; }
    .button { display: inline-block; background-color: #dc2626; color: white; padding: 12px 18px; text-decoration: none; border-radius: 10px; font-weight: 800; }
    .footer { border-top: 1px solid #e5e7eb; padding-top: 16px; text-align: center; color: #6b7280; font-size: 12px; }
    a { color: #2563eb; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <img src="${SITE_URL}/buyauto-logo-email.png" alt="BuyAuto" width="160" height="61" style="display: block; margin: 0 auto; border: 0; max-width: 100%;">
    </div>

    <div class="content">
      <p class="h1">Willkommen bei BuyAuto!</p>
      <p>Hallo ${escapeHtml(params.name)},</p>
      <p>Deine E-Mail-Adresse wurde erfolgreich bestätigt und dein Account ist nun aktiv.</p>
      <div style="text-align: center; margin: 22px 0;">
        <a href="${escapeHtml(params.buttonUrl)}" class="button">${escapeHtml(params.buttonLabel)}</a>
      </div>
      <p>Beste Grüsse<br>Dein BuyAuto Team</p>
    </div>

    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} BuyAuto</p>
    </div>
  </div>
</body>
</html>`,
  };
}
