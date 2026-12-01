import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import AuthLayout from "@/components/buyauto/auth/AuthLayout";
import AuthForm from "@/components/buyauto/auth/AuthForm";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { EXPIRED_LINK_NOTICE, EXPIRED_RESET_LINK_NOTICE, safeInternalPath } from "@/lib/buyauto/authRedirect";

export default function AuthPage() {
  const router = useRouter();
  const { user, loading, isAdmin, adminLoading } = useAuth();
  const [isRecovery, setIsRecovery] = useState(false);
  const [hashChecked, setHashChecked] = useState(false);

  // Listen directly to Supabase for the recovery event (most reliable for PKCE)
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      console.log("Auth event:", event);
      if (event === "PASSWORD_RECOVERY") {
        setIsRecovery(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // Check the URL hash and path immediately to see if this is a password recovery redirect from Supabase
  useEffect(() => {
    if (!router.isReady) return;
    
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      const search = window.location.search;
      const asPath = router.asPath; // Next.js original path before any history.replaceState
      
      // Only explicit recovery markers this app controls flip the page into
      // the «Neues Passwort» view. A bare `code=` is NOT enough: Supabase PKCE
      // signup-confirmation links also arrive as ?code=..., and treating them
      // as recovery showed fresh registrants a password-reset form. The
      // PASSWORD_RECOVERY auth event above stays the authoritative signal.
      if (
        hash.includes("type=recovery") ||
        search.includes("type=recovery") ||
        search.includes("reset=true") ||
        asPath.includes("type=recovery") ||
        asPath.includes("reset=true") ||
        router.query.type === "recovery" ||
        router.query.reset === "true"
      ) {
        setIsRecovery(true);
      }
      setHashChecked(true);
    }
  }, [router.isReady, router.asPath, router.query]);

  useEffect(() => {
    if (!router.isReady || !hashChecked) return;
    if (!user || loading || adminLoading) return;

    // CRITICAL: If the user is logging in via a password reset email, they are instantly
    // given a "recovery" session. We MUST NOT redirect them to the dashboard yet.
    if (isRecovery) return;

    const redirectParam = safeInternalPath(router.query.redirect ?? null);

    // An explicit ?redirect= wins for everyone — an admin re-authenticating
    // mid-flow should return where they were, not be forced into /admin.
    const redirectUrl = redirectParam ?? (isAdmin ? "/admin" : "/dashboard");

    const currentPath = router.pathname;
    const targetPath = redirectUrl.split("?")[0];

    if (currentPath !== targetPath) {
      void router.replace(redirectUrl);
    }
  }, [router, user, loading, isAdmin, adminLoading, hashChecked, isRecovery]);

  // Show loading spinner if checking auth state, or if they are logged in but we are about to redirect them
  if (!hashChecked || loading || adminLoading || (user && !isRecovery)) {
    return (
      <AuthLayout>
        <div className="flex items-center justify-center py-12">
          <div className="text-center space-y-3">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-500 mx-auto"></div>
            <p className="text-neutral-600 text-sm">
              {user && !isRecovery ? "Weiterleitung..." : "Wird geladen..."}
            </p>
          </div>
        </div>
      </AuthLayout>
    );
  }

  // ?view=register (and optionally ?type=garage) lets a link land straight on the
  // registration tab with the account type preselected — used by the calculator's
  // "signup for more searches" CTA.
  const viewParam = Array.isArray(router.query.view) ? router.query.view[0] : router.query.view;
  const typeParam = Array.isArray(router.query.type) ? router.query.type[0] : router.query.type;
  const initialView = isRecovery
    ? "update-password"
    : viewParam === "register"
      ? "register"
      : "login";
  const initialAccountType =
    typeParam === "garage" || typeParam === "dealer" ? "garage" : undefined;

  // The confirmation e-mail link must bring a new account back to where it
  // signed up from (e.g. the calculator), not to the Site URL.
  const returnPath = safeInternalPath(router.query.redirect ?? null) ?? undefined;

  // /auth/confirm sends people here when an email link was already used or
  // has expired; after logging in they continue to ?redirect= as usual.
  const noticeParam = Array.isArray(router.query.notice) ? router.query.notice[0] : router.query.notice;
  const notice =
    noticeParam === EXPIRED_LINK_NOTICE
      ? "Der Link ist abgelaufen oder wurde schon benutzt. Melde dich an, wir bringen dich danach direkt weiter."
      : noticeParam === EXPIRED_RESET_LINK_NOTICE
        ? "Der Link zum Zurücksetzen ist abgelaufen oder wurde schon benutzt. Unter «Passwort vergessen?» kannst du einen neuen anfordern."
        : undefined;

  return (
    <AuthLayout>
      <AuthForm
        initialView={initialView}
        initialAccountType={initialAccountType}
        returnPath={returnPath}
        notice={notice}
      />
    </AuthLayout>
  );
}