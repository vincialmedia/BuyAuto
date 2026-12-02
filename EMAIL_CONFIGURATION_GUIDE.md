
# Email Configuration Guide: Switching to Resend SMTP

Currently, your "Confirm Signup" emails are sent via Supabase's default mail server, which adds "via supabase.co" branding and may affect deliverability. To send these emails through your verified Resend domain, follow these steps.

## Phase 1: Get SMTP Credentials from Resend

1. Log in to your [Resend Dashboard](https://resend.com/api-keys).
2. Create a new API Key (or use an existing one).
   - **Name:** `Supabase SMTP` (recommended)
   - **Permission:** `Sending access` is sufficient.
3. Copy the API Key (it starts with `re_`).

## Phase 2: Configure Supabase Auth

1. Log in to your [Supabase Dashboard](https://supabase.com/dashboard).
2. Go to **Project Settings** (cog icon) → **Authentication**.
3. Scroll down to **SMTP Settings**.
4. Toggle **Enable Custom SMTP** to `ON`.
5. Enter the following details:
   - **Sender Email:** `onboarding@your-domain.com` (Must verify this domain in Resend first)
   - **Sender Name:** `BuyAuto`
   - **Host:** `smtp.resend.com`
   - **Port:** `465`
   - **Username:** `resend`
   - **Password:** `[Paste your Resend API Key here]` (e.g., `re_12345...`)
   - **Secure Connection:** Toggle `ON` (SSL/TLS)
6. Click **Save**.

## Phase 3: Customize the Email Template

Now that the *delivery* is fixed, you can fix the *content* to remove Supabase references.

1. In Supabase Dashboard, go to **Authentication** → **Email Templates**.
2. Select **Confirm Signup**.
3. Edit the **Subject**: e.g., `Confirm your registration on BuyAuto`
4. Edit the **Body** (HTML). You can use standard HTML here. The full BuyAuto template is `CONFIRMATION_EMAIL_TEMPLATE.html` in the repo root.
   
   **Basic Clean Template Example:**
   ```html
   &lt;h2&gt;Welcome to BuyAuto!&lt;/h2&gt;
   &lt;p&gt;Please confirm your email address to activate your account.&lt;/p&gt;
   &lt;p&gt;&lt;a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}" style="background-color: #000; color: #fff; padding: 10px 20px; text-decoration: none; border-radius: 5px;"&gt;Confirm Email&lt;/a&gt;&lt;/p&gt;
   &lt;p&gt;Or copy this link: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}&lt;/p&gt;
   ```
5. Click **Save**.

### The links in the auth emails

Every link points to `/auth/confirm`, which signs the person in with the one-time token in whatever browser opens the email (a mail app's built-in browser, another device) and then continues to `next`. The `{{ .ConfirmationURL }}` link only signed in the browser that started the sign-up.

| Template | Link (`href`, and the visible fallback link if the template shows one) |
| --- | --- |
| Confirm signup | `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}` |
| Reset password | `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery` |
| Magic link | Not sent by the site today (it never calls `signInWithOtp`). If it ever is: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=magiclink&next={{ .RedirectTo }}` |

- **Order:** deploy the code first, then change the templates right away. Links sent before the change (`?code=` links) keep working as before. A link sent again with «Link nochmals senden» signs in only with the new Confirm-signup template (before the change it only confirms the address).
- **How `{{ .RedirectTo }}` arrives:** Supabase renders templates with Go's `html/template`. Inside the `href` it percent-encodes the whole URL once (lowercase hex), e.g. `https://buyauto.ch/inserat-erstellen` becomes `https%3a%2f%2fbuyauto.ch%2finserat-erstellen`, and `/auth/confirm` reads it back once. In the visible link text it is printed as is; `/auth/confirm` accepts that form too.
- **What `{{ .RedirectTo }}` is:** the redirect the app asked for. The app always asks for a URL on the Site URL's host (`https://buyauto.ch`, see `src/lib/buyauto/authRedirect.ts`), which Supabase accepts without an allow-list entry, with at most one query parameter. Without a valid redirect Supabase uses the request's Referer or the Site URL; `/auth/confirm` then continues to the listing wizard if that browser holds a guest draft, otherwise to the dashboard.
- **Used or expired links** lead to the login form with a short note; after login the person continues to `next`.
- **Lifetime:** all of these links, and the login links in our notification emails, stay valid for the "Email OTP Expiration" set under Authentication → Sign In / Providers → Email. Keep it at 3600 s (1 hour, Supabase's default): it also covers the 6-digit code that comes with each email, and the dashboard warns above an hour. Supabase keeps one pending link per account and kind: a newer login link, magic link or password reset replaces the previous one, and using any link voids the others.
- **Click tracking:** with click tracking on for the sending domain, Resend rewrites every link, token included, through its own redirect. Keep click tracking off for the domain that sends auth and notification emails.
- **Notification emails** (new message, welcome, draft reminder) don't use these templates: the edge functions create the same kind of link with `auth.admin.generateLink`, which sends no email (`supabase/functions/_shared/loginLink.ts`).

## Phase 4: Verification

1. Go to your app and register a new test user.
2. Check the email inbox.
   - **From:** Should be your domain (e.g., `onboarding@buyauto.com`).
   - **Mailed-by:** Should be `resend.com` or your authenticated domain.
   - **Branding:** "via supabase.co" should be gone.

## Advanced Option: Total Control (Not Recommended yet)

If you absolutely need a React-based email template (identical to your other Resend emails) for the confirmation step, we would need to:
1. Disable "Confirm Email" auto-sending in Supabase.
2. Create a Database Trigger on `auth.users`.
3. Use the Admin API to generate a confirmation link manually.
4. Send it via an Edge Function using Resend SDK.

*Recommendation: Stick to the SMTP method above. It is more secure, reliable, and requires zero code maintenance.*
  