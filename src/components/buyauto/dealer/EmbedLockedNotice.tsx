import Head from "next/head";

/**
 * What an embed renders when the garage's package does not include the
 * website tools. Server-side counterpart of the dashboard's "Website-Tools ab
 * Growth" lock — without it the fence was UI-only and the iframe worked for
 * every plan (and for anyone who typed the public slug into the URL).
 *
 * The readers are the visitors of the garage's own website, so the text says only
 * that the list is not shown. It does not tell them which package the garage has;
 * the garage finds that in its dashboard.
 */
export function EmbedLockedNotice({
  garageName,
  kind = "inventory",
}: {
  garageName?: string | null;
  /** Which embed is locked: the vehicle list or the Eintauschwert-Rechner. */
  kind?: "inventory" | "calculator";
}) {
  const heading = kind === "calculator" ? "Rechner zurzeit nicht verfügbar" : "Fahrzeugliste zurzeit nicht verfügbar";
  const text =
    kind === "calculator"
      ? "Der Eintauschwert-Rechner wird hier im Moment nicht angezeigt."
      : `${garageName ? `Die Fahrzeuge von ${garageName}` : "Die Fahrzeuge dieser Garage"} werden hier im Moment nicht angezeigt.`;

  return (
    <>
      <Head>
        <title>{heading}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <main className="min-h-[200px] bg-white">
        <div className="mx-auto max-w-xl px-4 py-10 text-center">
          <p className="text-sm font-semibold text-neutral-900">{heading}</p>
          <p className="mt-2 text-sm text-neutral-600">{text}</p>
          <p className="mt-3 text-xs text-neutral-400">
            <a
              href="https://www.buyauto.ch/preise?type=garage"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-neutral-600"
            >
              Für Garagen: Website-Tools auf buyauto.ch
            </a>
          </p>
        </div>
      </main>
    </>
  );
}
