import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import authService, { isEmailSendCapReached, isResendTooSoon } from "@/services/authService";

// Supabase sends one confirmation email per address and minute at most.
const COOLDOWN_MS = 60_000;
// The hourly email budget refills at the end of its hour: no point in asking
// again a minute later.
const CAP_COOLDOWN_MS = 10 * 60_000;

/** For Supabase's rate-limit answers (isResendTooSoon), here and in the auth forms. */
export const TOO_SOON_MESSAGE = "Bitte warte eine Minute und versuch es dann nochmals.";
/** For the used-up email budget (isEmailSendCapReached): no time we could promise. */
export const EMAIL_CAP_MESSAGE = "Wir können gerade keine E-Mails senden. Bitte versuch es später nochmals.";

/** The note for one of Supabase Auth's rate-limit answers, or null for any other error. */
export function rateLimitMessage(error: unknown): string | null {
  if (isEmailSendCapReached(error)) return EMAIL_CAP_MESSAGE;
  return isResendTooSoon(error) ? TOO_SOON_MESSAGE : null;
}

type Props = {
  email: string;
  /** Where the new link leads after confirming (see authEmailRedirectUrl). */
  emailRedirectTo?: string;
  className?: string;
};

/**
 * «Link nochmals senden»: the sign-up confirmation email again, for someone
 * whose link expired or got lost. At most once a minute.
 */
export default function ResendSignupLink({ email, emailRedirectTo, className }: Props) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "limited" | "failed">("idle");
  const [note, setNote] = useState<string | null>(null);
  // How long the button stays off, or null while it is on.
  const [coolDownMs, setCoolDownMs] = useState<number | null>(null);
  const coolingDown = coolDownMs !== null;

  useEffect(() => {
    if (coolDownMs === null) return;
    const timer = window.setTimeout(() => setCoolDownMs(null), coolDownMs);
    return () => window.clearTimeout(timer);
  }, [coolDownMs]);

  const send = async () => {
    if (!email.trim() || coolingDown || state === "sending") return;
    setState("sending");
    try {
      await authService.resendSignupLink({ email, emailRedirectTo });
      setState("sent");
      setCoolDownMs(COOLDOWN_MS);
    } catch (error) {
      const message = rateLimitMessage(error);
      if (message) {
        setState("limited");
        setNote(message);
        setCoolDownMs(isEmailSendCapReached(error) ? CAP_COOLDOWN_MS : COOLDOWN_MS);
      } else {
        setState("failed");
      }
    }
  };

  return (
    <div className={className}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void send()}
        disabled={coolingDown || state === "sending"}
      >
        {state === "sending" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
        Link nochmals senden
      </Button>
      {state === "sent" && (
        <p className="mt-2 text-sm text-neutral-600" role="status">
          Wir haben dir einen neuen Link geschickt.
        </p>
      )}
      {state === "limited" && (
        <p className="mt-2 text-sm text-neutral-600" role="status">
          {note}
        </p>
      )}
      {state === "failed" && (
        <p className="mt-2 text-sm text-red-600" role="alert">
          Das hat nicht geklappt. Versuch es bitte nochmals.
        </p>
      )}
    </div>
  );
}
