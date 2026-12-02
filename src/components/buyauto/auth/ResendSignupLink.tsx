import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import authService, { isResendTooSoon } from "@/services/authService";

// Supabase sends one confirmation email per address and minute at most.
const COOLDOWN_MS = 60_000;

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
  const [state, setState] = useState<"idle" | "sending" | "sent" | "too-soon" | "failed">("idle");
  const [coolingDown, setCoolingDown] = useState(false);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setTimeout(() => setCoolingDown(false), COOLDOWN_MS);
    return () => window.clearTimeout(timer);
  }, [coolingDown]);

  const send = async () => {
    if (!email.trim() || coolingDown || state === "sending") return;
    setState("sending");
    try {
      await authService.resendSignupLink({ email, emailRedirectTo });
      setState("sent");
      setCoolingDown(true);
    } catch (error) {
      if (isResendTooSoon(error)) {
        setState("too-soon");
        setCoolingDown(true);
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
      {state === "too-soon" && (
        <p className="mt-2 text-sm text-neutral-600" role="status">
          Bitte warte eine Minute und versuch es dann nochmals.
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
