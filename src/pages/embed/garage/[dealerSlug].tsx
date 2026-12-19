import type { GetServerSideProps } from "next";
import Head from "next/head";
import { useEffect, useState } from "react";
import { SEO } from "@/components/SEO";
import { absoluteSiteUrl } from "@/lib/buyauto/entities";
import { parseYearMinParam } from "@/lib/buyauto/search";
import { supabase } from "@/integrations/supabase/client";
import { getPublicGarageBySlug } from "@/services/garageService";
import { EMBED_ROOT_ID, PublicDealerInventory } from "@/components/buyauto/dealer/PublicDealerInventory";
import { EmbedLockedNotice } from "@/components/buyauto/dealer/EmbedLockedNotice";

type PublicGarage = NonNullable<Awaited<ReturnType<typeof getPublicGarageBySlug>>>;

type PageProps =
  | {
      status: "ok";
      garage: PublicGarage;
      absoluteUrl: string;
      initialQuery: Record<string, string | number | boolean>;
      embedId: string;
    }
  | {
      status: "locked";
      garageName: string | null;
    }
  | {
      status: "error";
    };

/**
 * Whether the garage's effective package includes the website tools. The RPC
 * resolves the same entitlement chain the app uses (override → subscription →
 * garages.plan) under SECURITY DEFINER, so it works with the anon key.
 * Fails OPEN: a transient error must not blank a paying dealer's website.
 */
async function websiteToolsEnabled(garageId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("get_garage_website_tools_enabled", {
      p_garage_id: garageId,
    });
    if (error) throw error;
    return data !== false;
  } catch (e) {
    console.error("embed: website-tools check failed, failing open", e);
    return true;
  }
}

function parseNumber(value: string | string[] | undefined): number | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function parseString(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() ? v.trim() : undefined;
}

export const getServerSideProps: GetServerSideProps<PageProps> = async (ctx) => {
  const dealerSlugRaw = ctx.params?.dealerSlug;
  const dealerSlug = typeof dealerSlugRaw === "string" ? dealerSlugRaw : null;

  if (!dealerSlug) return { props: { status: "error" } };

  try {
    const garage = await getPublicGarageBySlug(dealerSlug);
    if (!garage || !garage.slug) return { notFound: true };

    // The slug is public (it's the profile URL), so without this check the
    // "Website-Tools" fence would be dashboard-cosmetics only.
    if (!(await websiteToolsEnabled(garage.id))) {
      return { props: { status: "locked", garageName: garage.garage_name ?? null } };
    }

    const embedId = parseString(ctx.query.embedId) ?? "buyauto-dealer-inventory";
    // The iframe src shown in the embed code below: always the production host.
    const absoluteUrl = absoluteSiteUrl(`/embed/garage/${garage.slug}?embedId=${encodeURIComponent(embedId)}`);

    const initialQuery: Record<string, string | number | boolean> = {};
    const saleType = parseString(ctx.query.saleType);
    const yearMin = parseYearMinParam(ctx.query.yearMin);
    const priceMin = parseNumber(ctx.query.priceMin);
    const priceMax = parseNumber(ctx.query.priceMax);
    const monthsMax = parseNumber(ctx.query.monthsMax);
    const sort = parseString(ctx.query.sort);

    if (saleType) initialQuery.saleType = saleType;
    if (typeof yearMin === "number") initialQuery.yearMin = yearMin;
    if (typeof priceMin === "number") initialQuery.priceMin = priceMin;
    if (typeof priceMax === "number") initialQuery.priceMax = priceMax;
    if (typeof monthsMax === "number") initialQuery.monthsMax = monthsMax;
    if (sort) initialQuery.sort = sort;

    return {
      props: {
        status: "ok",
        garage,
        absoluteUrl,
        initialQuery,
        embedId,
      },
    };
  } catch {
    return { props: { status: "error" } };
  }
};

export default function DealerInventoryEmbedPage(props: PageProps) {
  // The embed code is a help for the garage that opens this URL directly. Inside an
  // iframe on the garage's website its visitors must not see it, so it stays out of
  // the server HTML and appears only once the page knows it is the top window.
  const [isTopWindow, setIsTopWindow] = useState(false);
  useEffect(() => {
    let top = false;
    try {
      top = window.self === window.top;
    } catch {
      top = false;
    }
    setIsTopWindow(top);
  }, []);

  if (props.status === "locked") {
    return <EmbedLockedNotice garageName={props.garageName} />;
  }

  if (props.status === "error") {
    return (
      <main className="min-h-screen bg-white">
        <div className="mx-auto max-w-4xl px-4 py-10">
          <p className="text-sm text-neutral-600">Embed nicht verfügbar.</p>
        </div>
      </main>
    );
  }

  return (
    <>
      <Head>
        <meta name="robots" content="noindex, nofollow" />
      </Head>

      <SEO title={`${props.garage.garage_name} – Fahrzeuge | BuyAuto`} description="Fahrzeuge auf BuyAuto" url="" />

      {/* No min-h-screen: the wrapper's height is posted to the host iframe. */}
      <main id={EMBED_ROOT_ID} className="bg-white">
        <div className="mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-6">
          <PublicDealerInventory
            garageId={props.garage.id}
            initialQuery={props.initialQuery}
            embedId={props.embedId}
            className="shadow-none"
          />
        </div>

        {isTopWindow ? (
        <div className="px-3 pb-6">
          <div className="mx-auto max-w-6xl">
            <details className="rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-700">
              <summary className="cursor-pointer select-none font-medium text-neutral-900">Embed-Code (Auto-Höhe)</summary>
              <div className="mt-3 space-y-3">
                <p className="text-neutral-600">
                  Füge diesen Code auf deiner Website ein. Er passt die Höhe automatisch an (mobilfreundlich).
                </p>
                <pre className="overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs text-white">
{`<iframe
  id="${props.embedId}"
  src="${props.absoluteUrl}"
  style="width:100%;border:0;display:block;"
  loading="lazy"
  referrerpolicy="no-referrer-when-downgrade"
></iframe>
<script>
  (function () {
    var iframe = document.getElementById("${props.embedId}");
    if (!iframe) return;

    function setHeight(h) {
      if (typeof h !== "number") return;
      iframe.style.height = Math.max(480, Math.ceil(h)) + "px";
    }

    function onMessage(event) {
      if (!event || !event.data) return;
      if (event.source !== iframe.contentWindow) return;

      if (event.data.type === "buyauto:resize") {
        if (event.data.id !== "${props.embedId}") return;
        return setHeight(event.data.height);
      }

      if (event.data.type === "BUY_AUTO_IFRAME_HEIGHT") {
        return setHeight(event.data.height);
      }
    }

    window.addEventListener("message", onMessage, false);
  })();
</script>`}
                </pre>
              </div>
            </details>
          </div>
        </div>
        ) : null}
      </main>
    </>
  );
}