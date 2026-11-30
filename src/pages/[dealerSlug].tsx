import type { GetServerSideProps } from "next";
import Head from "next/head";
import { SEO } from "@/components/SEO";
import { getPublicGarageBySlug } from "@/services/garageService";
import { searchDealerListingsOrThrow } from "@/services/listingsService";
import type { SearchResult } from "@/lib/buyauto/search";
import { PublicDealerInventory } from "@/components/buyauto/dealer/PublicDealerInventory";
import { DealerHeroHeader } from "@/components/buyauto/dealer/DealerHeroHeader";
import { DealerAboutAndMap } from "@/components/buyauto/dealer/DealerAboutAndMap";
import { DealerTeamAndHours } from "@/components/buyauto/dealer/DealerTeamAndHours";
import { StructuredData } from "@/components/buyauto/StructuredData";
import { isIndexableGarage, isRejectedOnlyByTestSlugPart } from "@/lib/buyauto/garageIndexing";
import { absoluteSiteUrl } from "@/lib/buyauto/entities";

// Slugs already logged by this server instance (see the test-slug warning below).
const loggedTestSlugs = new Set<string>();

type PublicGarage = NonNullable<Awaited<ReturnType<typeof getPublicGarageBySlug>>>;

type PageProps =
  | {
      ok: true;
      garage: PublicGarage;
      logoUrl: string | null;
      absoluteUrl: string;
      /** First inventory page, server-rendered (same query as the component's default). */
      initialResults: SearchResult;
      /** Description, at least one live listing and a real slug (garageIndexing.ts); else noindex. */
      indexable: boolean;
    }
  | {
      ok: false;
    };

function getSafeDescription(description: string | null): string {
  const d = (description ?? "").trim();
  if (!d) return "Fahrzeuge & Angebote von diesem Händler auf BuyAuto entdecken.";
  return d.length > 160 ? `${d.slice(0, 157)}...` : d;
}

export const getServerSideProps: GetServerSideProps<PageProps> = async (ctx) => {
  const dealerSlugRaw = ctx.params?.dealerSlug;
  const dealerSlug = typeof dealerSlugRaw === "string" ? dealerSlugRaw : null;

  if (!dealerSlug) return { notFound: true };

  // Dealer profiles change rarely – let the CDN cache them briefly.
  ctx.res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");

  try {
    const garage = await getPublicGarageBySlug(dealerSlug);

    if (!garage || !garage.slug) {
      return { notFound: true };
    }

    // Canonical and og:url: always the production host (see absoluteSiteUrl).
    const absoluteUrl = absoluteSiteUrl(`/${garage.slug}`);
    const logoUrl = garage.logo_url ?? null;
    // Count and card prices in the server HTML; a failed query lands in the 503 below.
    const initialResults = JSON.parse(
      JSON.stringify(await searchDealerListingsOrThrow(garage.id, { page: 1, sort: "dateDesc" }))
    ) as SearchResult;
    // The same rule decides the sitemap entry (sitemap.xml.ts).
    const indexingInput = { slug: garage.slug, description: garage.description, liveListingCount: initialResults.total };
    const indexable = isIndexableGarage(indexingInput);
    // A garage with text and listings that only a "test"/"demo" slug part keeps out of the
    // index might be a real one: say so once, so a false positive does not stay invisible.
    if (isRejectedOnlyByTestSlugPart(indexingInput) && !loggedTestSlugs.has(garage.slug)) {
      loggedTestSlugs.add(garage.slug);
      console.warn("Garage microsite kept noindex by a test slug part only:", { slug: garage.slug });
    }

    return {
      props: {
        ok: true,
        garage,
        logoUrl,
        absoluteUrl,
        initialResults,
        indexable,
      },
    };
  } catch {
    // Transient backend error on a real, sitemap-listed URL: respond 503 (retry later) +
    // noindex instead of a 200 soft-404 page Google can de-list.
    if (ctx.res) {
      ctx.res.statusCode = 503;
      ctx.res.setHeader("Retry-After", "120");
      ctx.res.setHeader("Cache-Control", "no-store");
    }
    return { props: { ok: false } };
  }
};

export default function DealerMicrositePage(props: PageProps) {
  if (!props.ok) {
    return (
      <>
        <Head>
          <title>Händlerprofil nicht verfügbar | BuyAuto</title>
          <meta name="robots" content="noindex" />
        </Head>
        <main className="min-h-screen bg-white">
          <div className="mx-auto max-w-4xl px-6 py-16">
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900">Händlerprofil nicht verfügbar</h1>
            <p className="mt-3 text-neutral-600">Dieses Händlerprofil konnte nicht geladen werden.</p>
          </div>
        </main>
      </>
    );
  }

  const { garage, logoUrl, absoluteUrl, indexable } = props;

  const title = `${garage.garage_name} – Fahrzeuge & Angebote | BuyAuto`;
  const description = getSafeDescription(garage.description);
  // Share image: the garage's header photo, else BuyAuto's share image. The logo is a
  // small square and stays out of the large preview card (it is in the JSON-LD).
  const image = garage.header_image_url || "/share-logo.jpg";

  const openingHours = garage.opening_hours;
  const teamMembers = garage.team_members;

  return (
    <>
      {/* Without a description or a live listing the microsite is "noindex, follow" and
          sends no canonical (never canonical and noindex together). */}
      <SEO title={title} description={description} image={image} url={indexable ? absoluteUrl : ""} />
      {!indexable && (
        <Head>
          <meta name="robots" content="noindex, follow" />
        </Head>
      )}
      <StructuredData
        type="dealer"
        dealerData={{
          name: garage.garage_name,
          slug: garage.slug,
          description: garage.description,
          city: garage.city,
          websiteUrl: garage.website_url,
          phoneNumber: garage.phone_number,
          contactEmail: garage.contact_email,
          headerImageUrl: garage.header_image_url,
          logoUrl,
          openingHours,
        }}
      />

      <main className="min-h-screen bg-white">
        <DealerHeroHeader
          garageName={garage.garage_name}
          slug={garage.slug}
          city={garage.city}
          description={garage.description}
          headerImageUrl={garage.header_image_url}
          logoUrl={logoUrl}
          websiteUrl={garage.website_url}
          phoneNumber={garage.phone_number}
          contactEmail={garage.contact_email}
          services={garage.services || []}
        />

        <div className="pt-28 md:pt-32" />

        <DealerAboutAndMap
          garageName={garage.garage_name}
          city={garage.city}
          description={garage.description}
          services={garage.services || []}
          websiteUrl={garage.website_url}
          phoneNumber={garage.phone_number}
          contactEmail={garage.contact_email}
          className="pb-16 md:pb-20"
        />

        <DealerTeamAndHours teamMembers={teamMembers} openingHours={openingHours} className="pb-20 md:pb-24" />

        <section id="inventory" className="mx-auto max-w-6xl px-6 pb-16 md:pb-24">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-neutral-900">Inventar</h2>
              <p className="mt-2 text-sm text-neutral-600">Finde alle Fahrzeuge dieses Händlers – mit Filtern & Sortierung.</p>
            </div>
          </div>

          <PublicDealerInventory garageId={garage.id} initialResults={props.initialResults} />
        </section>
      </main>
    </>
  );
}