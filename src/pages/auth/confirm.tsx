import { useCallback, useEffect, useRef, useState } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import type { User } from "@supabase/supabase-js";
import { isAuthApiError } from "@supabase/supabase-js";
import { toast } from "sonner";
import { Loader2, MailCheck } from "lucide-react";
import AuthLayout from "@/components/buyauto/auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import authService, { type EmailLinkType } from "@/services/authService";
import { getMyListingDrafts } from "@/services/listingDraftService";
import {
  EXPIRED_RESET_LINK_NOTICE,
  RECOVERY_PATH,
  expiredLinkLoginPath,
  fallbackAuthNext,
  resolveAuthNext,
} from "@/lib/buyauto/authRedirect";
import { hasGuestListingDraft } from "@/lib/buyauto/guestListingDraft";
import { hasAnyUserInput } from "@/components/buyauto/create-listing/wizardResume";
import type { ListingData } from "@/lib/buyauto/types";

/**
 * Email links land here: sign-up confirmation (type=email), login links from
 * our notification emails (type=magiclink) and password reset (type=recovery).
 * The one-time token is verified in the browser, not on the server, so link
 * scanners that fetch the page without running JavaScript don't use it up.
 * Links that still carry a PKCE ?code= go elsewhere and are not affected.
 */

declare global {
  interface Window {
    __buyautoEmailLink?: string;
  }
}

/**
 * Runs while the HTML is parsed, before any bundle, analytics or third-party
 * script: takes the link's query (token, type, next) out of the address bar
 * and keeps it in memory only. No page view, log line, Referer or history
 * entry carries the token after this. Idempotent (a second run finds no query).
 */
const TAKE_LINK_QUERY_SCRIPT = `(function(){try{var l=window.location;if(!/\\/auth\\/confirm\\/?$/.test(l.pathname)||!l.search)return;window.__buyautoEmailLink=l.search;window.history.replaceState(null,"",l.pathname);}catch(e){}})();`;

const LINK_TYPES: ReadonlySet<string> = new Set<EmailLinkType>(["email", "signup", "magiclink", "recovery"]);
// Supabase's hashed token: hex, "pkce_"-prefixed when the project uses PKCE.
const TOKEN_HASH_RE = /^[A-Za-z0-9_-]{8,256}$/;

type Link = { tokenHash: string | null; type: EmailLinkType | null; target: string };
type View = "verifying" | "switch-back" | "retry";

/**
 * A toast through sonner once its Toaster is there: _app loads it after
 * hydration, and it shows only toasts fired after it has mounted (it then
 * subscribes in an effect). Waits a few seconds at most.
 */
async function toastOnceToasterIsReady(message: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!document.querySelector('section[aria-label^="Notifications"]') && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  toast.info(message);
}

/**
 * The link's query, read once: from the inline script, else (the script did
 * not run, e.g. after a client-side navigation here) from the address bar,
 * stripped right away together with the router state that holds it.
 */
function takeLinkQuery(): string {
  let query = window.__buyautoEmailLink ?? "";
  delete window.__buyautoEmailLink;
  if (window.location.search) {
    if (!query) query = window.location.search;
    window.history.replaceState(null, "", window.location.pathname);
  }
  return query;
}

function readLink(): Link {
  const params = new URLSearchParams(takeLinkQuery());
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  return {
    tokenHash: tokenHash && TOKEN_HASH_RE.test(tokenHash) ? tokenHash : null,
    type: type && LINK_TYPES.has(type) ? (type as EmailLinkType) : null,
    target: resolveAuthNext(params.get("next"), window.location.origin) ?? fallbackAuthNext(hasGuestListingDraft()),
  };
}

/** Supabase turned the token down (used, expired, invalid): retrying won't help. */
function isRejectedLink(error: unknown): boolean {
  return isAuthApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
}

async function hasServerDraft(user: User): Promise<boolean> {
  try {
    const drafts = await getMyListingDrafts({ user });
    return drafts.some((draft) => hasAnyUserInput(draft.data as ListingData));
  } catch {
    // Unknown: let the wizard decide, it resumes whatever exists.
    return true;
  }
}

export default function AuthConfirmPage() {
  const router = useRouter();
  const [view, setView] = useState<View>("verifying");
  const linkRef = useRef<Link | null>(null);
  const startedRef = useRef(false);

  const finish = useCallback(
    async (link: Link, user: User | null) => {
      if (link.type === "recovery") {
        await router.replace(RECOVERY_PATH);
        return;
      }
      // A sign-up from the listing wizard, confirmed in a browser that has
      // neither the guest draft nor a server draft: the wizard would open
      // empty here. The tab where the seller registered continues by itself.
      const isSignup = link.type === "email" || link.type === "signup";
      const toWizard = link.target.split("?")[0] === "/inserat-erstellen";
      if (isSignup && toWizard && user && !hasGuestListingDraft() && !(await hasServerDraft(user))) {
        setView("switch-back");
        return;
      }
      await router.replace(link.target);
    },
    [router]
  );

  const verify = useCallback(async () => {
    const link = linkRef.current;
    if (!link) return;
    setView("verifying");

    if (link.tokenHash && link.type) {
      try {
        const { data: before } = await supabase.auth.getSession();
        const { user } = await authService.verifyEmailLink({ tokenHash: link.tokenHash, type: link.type });
        // Used up: never sent again, also not by «Nochmals versuchen».
        link.tokenHash = null;
        // The link signs in its own account, replacing one this browser was
        // signed in with: say so instead of switching silently, on the page
        // the link leads to (sonner stacks it with that page's own toasts).
        const previous = before.session?.user;
        const switchedTo = previous && user && previous.id !== user.id && user.email ? user.email : null;
        await finish(link, user ?? null);
        if (switchedTo) void toastOnceToasterIsReady(`Du bist jetzt als ${switchedTo} angemeldet.`);
        return;
      } catch (error) {
        if (!isRejectedLink(error)) {
          // Network or server trouble: the token may still be good.
          setView("retry");
          return;
        }
        link.tokenHash = null;
      }
    }

    // Used, expired or incomplete link. A browser that is signed in already
    // just continues; otherwise log in first, then continue to the target.
    const { data } = await supabase.auth.getSession();
    if (link.type === "recovery") {
      // Never «Neues Passwort» without the link's own recovery session: the
      // session in this browser may belong to another account.
      await router.replace(
        data.session ? link.target : expiredLinkLoginPath(link.target, EXPIRED_RESET_LINK_NOTICE)
      );
      return;
    }
    if (data.session) {
      await finish(link, data.session.user);
      return;
    }
    await router.replace(expiredLinkLoginPath(link.target));
  }, [finish, router]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    linkRef.current = readLink();
    void verify();
  }, [verify]);

  return (
    <>
      <Head>
        <script dangerouslySetInnerHTML={{ __html: TAKE_LINK_QUERY_SCRIPT }} />
      </Head>
      <AuthLayout title="Anmeldung | BuyAuto" description="Anmeldung über den Link aus deiner E-Mail.">
        {view === "verifying" ? (
          <div className="flex justify-center py-12" role="status" aria-label="Wird geprüft">
            <Loader2 className="h-8 w-8 animate-spin text-red-500" aria-hidden />
          </div>
        ) : view === "switch-back" ? (
          <div className="rounded-3xl border border-neutral-200 bg-white p-6 sm:p-8 text-center shadow-sm">
            <MailCheck className="mx-auto h-8 w-8 text-green-600" aria-hidden />
            <p className="mt-4 text-base text-neutral-800">
              E-Mail bestätigt. Wechsle zurück zum Fenster, in dem du dein Inserat erfasst hast – dort geht es
              automatisch weiter.
            </p>
          </div>
        ) : (
          <div className="rounded-3xl border border-neutral-200 bg-white p-6 sm:p-8 text-center shadow-sm">
            <p className="text-base text-neutral-800">
              Das hat nicht geklappt. Prüfe deine Internetverbindung und versuch es nochmals.
            </p>
            <Button type="button" className="mt-5 rounded-2xl" onClick={() => void verify()}>
              Nochmals versuchen
            </Button>
          </div>
        )}
      </AuthLayout>
    </>
  );
}
