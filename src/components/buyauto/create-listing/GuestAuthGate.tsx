import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LockKeyhole, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { queueLoginEvent, setUser, track } from "@/lib/analytics";
import authService, { isEmailNotConfirmed } from "@/services/authService";
import GoogleSignInButton from "@/components/buyauto/auth/GoogleSignInButton";
import ResendSignupLink, { rateLimitMessage } from "@/components/buyauto/auth/ResendSignupLink";
import { canOfferGoogleSignIn } from "@/lib/buyauto/googleSignIn";
import { authEmailRedirectUrl } from "@/lib/buyauto/authRedirect";

// While the «bitte E-Mail bestätigen» screen is open, this tab keeps trying to
// sign in with the password just chosen, so it carries on by itself once the
// address is confirmed (often on another device). Never more often than once
// per RETRY_MIN_INTERVAL_MS, counting focus, visibility and timer attempts
// together, and only for RETRY_WINDOW_MS: at most 45 attempts, far below
// Supabase's sign-in rate limit.
const RETRY_MIN_INTERVAL_MS = 20_000;
const RETRY_WINDOW_MS = 15 * 60_000;

/**
 * Shown at the final step when a guest (not logged in) wants to publish. They
 * authenticate here *inline* — no navigation — so the listing they just filled
 * in stays in memory and the wizard continues straight to payment afterwards.
 * On successful sign-in, AuthContext's onAuthStateChange sets `user`, the parent
 * re-renders past this gate automatically, so no explicit callback is needed.
 */
export default function GuestAuthGate() {
  const { toast } = useToast();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirmSent, setConfirmSent] = useState(false);
  // True while the retries below run; the screen then says it goes on by itself.
  const [retrying, setRetrying] = useState(false);
  // How the confirmation screen was reached: right after signing up, or by
  // logging in with an address that was never confirmed (its link is likely
  // expired by now).
  const [confirmReason, setConfirmReason] = useState<"signup" | "login">("signup");
  // The password for the retries below; emptied once they stop.
  const pendingPasswordRef = useRef("");

  useEffect(() => {
    if (!confirmSent) return;
    const mail = email.trim();
    if (!mail || !pendingPasswordRef.current) {
      setRetrying(false);
      return;
    }

    const startedAt = Date.now();
    // The sign-up itself just counted as the last attempt.
    let lastAttemptAt = startedAt;
    let inFlight = false;
    let stopped = false;
    let timer: number | undefined;

    const forgetPassword = () => {
      pendingPasswordRef.current = "";
      setPassword("");
    };

    const stop = () => {
      stopped = true;
      setRetrying(false);
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };

    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped) return;
      timer = window.setTimeout(() => void attempt(), Math.max(0, lastAttemptAt + RETRY_MIN_INTERVAL_MS - Date.now()));
    };

    const attempt = async () => {
      if (stopped || inFlight) return;
      const now = Date.now();
      if (now - startedAt >= RETRY_WINDOW_MS || !pendingPasswordRef.current) {
        stop();
        forgetPassword();
        return;
      }
      if (now - lastAttemptAt < RETRY_MIN_INTERVAL_MS) {
        // Too soon (a focus event, or a timer that fired a few ms early by
        // the wall clock): keep the timer armed for the next allowed attempt.
        schedule();
        return;
      }
      inFlight = true;
      lastAttemptAt = now;
      try {
        const result = await authService.signInIfConfirmed({ email: mail, password: pendingPasswordRef.current });
        if (result === "signed_in") {
          stop();
          forgetPassword();
          toast({ title: "E-Mail bestätigt", description: "Du kannst dein Inserat jetzt veröffentlichen." });
          // AuthContext updates `user`; the parent re-renders past this gate
          // with the draft and photos still in memory, as after a login.
          return;
        }
        // "Email not confirmed": expected until the link is clicked. Silent.
      } catch {
        // Left while the request ran («Andere E-Mail-Adresse verwenden»): the
        // form, or a new confirmation screen, owns the state now.
        if (stopped) return;
        // Anything else (rate limit, network, changed password): stop and
        // leave the screen as it is.
        stop();
        forgetPassword();
        return;
      } finally {
        inFlight = false;
      }
      schedule();
    };

    function onFocus() {
      void attempt();
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") void attempt();
    }

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    schedule();
    return () => {
      stop();
      pendingPasswordRef.current = "";
    };
    // Runs once per confirmation screen; email and password are fixed while it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmSent]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const mail = email.trim();
    if (!mail || !password) {
      toast({ title: "Bitte E-Mail und Passwort eingeben", variant: "destructive" });
      return;
    }
    if (mode === "register" && (!firstName.trim() || !lastName.trim())) {
      toast({
        title: "Bitte Vor- und Nachname eingeben",
        description: "Dein Name wird bei deinem Inserat als Anbieter angezeigt.",
        variant: "destructive",
      });
      return;
    }
    if (mode === "register" && password.length < 8) {
      toast({ title: "Passwort zu kurz", description: "Mindestens 8 Zeichen.", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      if (mode === "login") {
        await authService.signIn({ email: mail, password });
        // Sent by AnalyticsProvider once the profile (role) has loaded.
        queueLoginEvent();
        toast({ title: "Willkommen zurück!", description: "Dein Inserat wird jetzt veröffentlicht." });
        // AuthContext updates `user`; the parent re-renders past this gate.
      } else {
        // Send the confirmation link back into the wizard: the draft (and, with
        // the IndexedDB photo store, the photos) are waiting there. On the
        // Supabase Site URL's host in production, so Supabase accepts it.
        const res = await authService.signUp({
          email: mail,
          password,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          accountType: "private",
          emailRedirectTo: authEmailRedirectUrl("/inserat-erstellen"),
          signupSource: "listing_wizard",
        });
        // signUp resolved: Supabase created the account (duplicates throw).
        // Reported here rather than in either branch below because the
        // confirmation branch never returns to this component.
        setUser(null, "private");
        track("sign_up", { method: "email" });

        if (res.session) {
          toast({ title: "Konto erstellt!", description: "Dein Inserat wird jetzt veröffentlicht." });
        } else {
          // Email confirmation required — the draft is kept safe locally, and
          // this tab signs in by itself once the address is confirmed.
          pendingPasswordRef.current = password;
          setConfirmReason("signup");
          setRetrying(true);
          setConfirmSent(true);
        }
      }
    } catch (err: any) {
      if (mode === "login" && isEmailNotConfirmed(err)) {
        // Signed up earlier but not confirmed yet: the confirmation screen,
        // which goes on by itself once confirmed and can send a new link.
        pendingPasswordRef.current = password;
        setConfirmReason("login");
        setRetrying(true);
        setConfirmSent(true);
        return;
      }
      const raw = String(err?.message ?? "");
      const emailAlreadyExists = err?.code === "email_exists" || /already registered|user already/i.test(raw);
      const msg = /invalid login credentials/i.test(raw)
        ? canOfferGoogleSignIn()
          ? "E-Mail oder Passwort ist falsch. Konto mit Google erstellt? Dann melde dich oben mit Google an."
          : "E-Mail oder Passwort ist falsch."
        : emailAlreadyExists
          ? "Diese E-Mail existiert bereits, bitte logge dich ein."
          : rateLimitMessage(err) ?? (raw || "Etwas ist schiefgelaufen. Bitte versuche es erneut.");
      // Flip over to the login tab so the user can sign in with the existing account.
      if (emailAlreadyExists) setMode("login");
      toast({ title: "Anmeldung fehlgeschlagen", description: msg, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  if (confirmSent) {
    const fromLogin = confirmReason === "login";
    // Ends the retries (the effect's cleanup) and shows the form again: the
    // login tab to sign in, or the tab the screen came from to change the
    // address (a sign-up keeps its names).
    const backToForm = (nextMode: "login" | "register") => {
      setConfirmSent(false);
      setMode(nextMode);
    };
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-neutral-200 bg-white p-6 sm:p-8 text-center shadow-sm">
        <h3 className="text-lg font-semibold text-neutral-900">
          {fromLogin ? "Bitte bestätige deine E-Mail-Adresse" : "Fast geschafft – bitte E-Mail bestätigen"}
        </h3>
        {retrying ? (
          fromLogin ? (
            <p className="mt-2 text-sm text-neutral-600">
              Deine E-Mail-Adresse <span className="font-medium">{email.trim()}</span> ist noch nicht bestätigt.
              Tipp auf den Link in unserer E-Mail oder hol dir unten einen neuen – danach geht es hier automatisch
              weiter. Lass diese Seite offen.
            </p>
          ) : (
            <p className="mt-2 text-sm text-neutral-600">
              Wir haben dir eine E-Mail an <span className="font-medium">{email.trim()}</span> geschickt. Tipp auf
              den Link – danach geht es hier automatisch weiter. Lass diese Seite offen.
            </p>
          )
        ) : (
          <>
            <p className="mt-2 text-sm text-neutral-600">
              {fromLogin ? (
                <>
                  Deine E-Mail-Adresse <span className="font-medium">{email.trim()}</span> ist noch nicht bestätigt.
                </>
              ) : (
                <>
                  Wir haben dir eine E-Mail an <span className="font-medium">{email.trim()}</span> geschickt.
                </>
              )}{" "}
              Schon bestätigt? Dann melde dich hier an.
            </p>
            <Button type="button" className="mt-4" onClick={() => backToForm("login")}>
              Anmelden
            </Button>
          </>
        )}
        <ResendSignupLink
          email={email}
          emailRedirectTo={authEmailRedirectUrl("/inserat-erstellen")}
          className="mt-4"
        />
        {retrying && (
          <button
            type="button"
            className="mt-4 text-sm text-neutral-500 underline"
            onClick={() => backToForm(fromLogin ? "login" : "register")}
          >
            Andere E-Mail-Adresse verwenden
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md rounded-3xl border border-neutral-200 bg-white p-6 sm:p-8 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary shrink-0">
          <LockKeyhole className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <h3 className="text-lg font-semibold tracking-tight text-neutral-900">Fast geschafft!</h3>
          <p className="text-sm text-neutral-600">
            Melde dich an, um dein Inserat zu veröffentlichen. Deine Angaben bleiben erhalten.
          </p>
        </div>
      </div>

      {/* Google signs in on the spot, no confirmation e-mail: the wizard is
          still in memory, so it carries on to publishing like after a login. */}
      <GoogleSignInButton
        className="mt-5"
        divider="below"
        showTerms
        disabled={loading}
        onSignedIn={({ isNewAccount }) => {
          toast({
            title: isNewAccount ? "Konto erstellt!" : "Willkommen zurück!",
            description: "Dein Inserat wird jetzt veröffentlicht.",
          });
        }}
      />

      <div className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-neutral-100 p-1 text-sm font-medium">
        <button
          type="button"
          onClick={() => setMode("login")}
          className={`rounded-xl py-2 transition-colors ${mode === "login" ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"}`}
        >
          Anmelden
        </button>
        <button
          type="button"
          onClick={() => setMode("register")}
          className={`rounded-xl py-2 transition-colors ${mode === "register" ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"}`}
        >
          Registrieren
        </button>
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        {mode === "register" && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="guest-auth-first-name" className="text-sm font-medium text-neutral-700">
                Vorname
              </Label>
              <Input
                id="guest-auth-first-name"
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Max"
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="guest-auth-last-name" className="text-sm font-medium text-neutral-700">
                Nachname
              </Label>
              <Input
                id="guest-auth-last-name"
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Muster"
                className="rounded-xl"
              />
            </div>
            <p className="col-span-2 text-xs text-neutral-500">
              Dein Name wird bei deinem Inserat als Anbieter angezeigt. In deinem Dashboard kannst du
              stattdessen jederzeit anonym als «Privatanbieter» auftreten.
            </p>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="guest-auth-email" className="text-sm font-medium text-neutral-700">
            E-Mail
          </Label>
          <Input
            id="guest-auth-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@beispiel.ch"
            className="rounded-xl"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="guest-auth-password" className="text-sm font-medium text-neutral-700">
            Passwort
          </Label>
          <Input
            id="guest-auth-password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "register" ? "Mindestens 8 Zeichen" : "••••••••"}
            className="rounded-xl"
          />
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="w-full rounded-2xl bg-gradient-to-r from-primary to-primary/80 text-white hover:opacity-95"
        >
          {loading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Bitte warten…
            </>
          ) : mode === "login" ? (
            "Anmelden & veröffentlichen"
          ) : (
            "Konto erstellen & veröffentlichen"
          )}
        </Button>

        {mode === "register" && (
          <p className="text-center text-xs leading-relaxed text-neutral-500">
            Mit der Registrierung akzeptierst du die{" "}
            <Link href="/agb" className="underline underline-offset-2 hover:text-neutral-700">
              AGB
            </Link>
            . Wie wir deine Daten bearbeiten, steht in der{" "}
            <Link href="/datenschutz" className="underline underline-offset-2 hover:text-neutral-700">
              Datenschutzerklärung
            </Link>
            .
          </p>
        )}
      </form>
    </div>
  );
}
