/**
 * Checks for the site-wide schema.org entities (src/lib/buyauto/entities.ts):
 * `npx tsx scripts/test-entities.ts`. The Organization carries only what /impressum
 * says, and the founder's name matches FOUNDER_TAKEOVER. Exits non-zero on failure.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  FOUNDER_NAME,
  FOUNDER_PERSON_ID,
  FOUNDER_REF,
  ORGANIZATION_ADDRESS,
  ORGANIZATION_EMAIL,
  ORGANIZATION_ID,
  ORGANIZATION_JSON_LD,
  ORGANIZATION_REF,
  SITE_URL,
  absoluteSiteUrl,
} from "../src/lib/buyauto/entities";
import { FOUNDER_TAKEOVER } from "../src/lib/buyauto/facts";

assert.equal(ORGANIZATION_ID, "https://www.buyauto.ch/#organization");
assert.equal(FOUNDER_PERSON_ID, "https://www.buyauto.ch/#vincent-haenggi");
// References keep the @id and add only @type and name (the same entity, no new fact).
assert.deepEqual(ORGANIZATION_REF, { "@type": "Organization", "@id": ORGANIZATION_ID, name: ORGANIZATION_JSON_LD.name });
assert.deepEqual(FOUNDER_REF, { "@type": "Person", "@id": FOUNDER_PERSON_ID, name: FOUNDER_NAME });
assert.equal(FOUNDER_NAME, FOUNDER_TAKEOVER.person, "same name as the founder facts");

assert.equal(ORGANIZATION_JSON_LD["@id"], ORGANIZATION_ID);
assert.equal(ORGANIZATION_JSON_LD.founder["@id"], FOUNDER_PERSON_ID, "founder names the Person @id");
assert.ok(!("sameAs" in ORGANIZATION_JSON_LD), "no empty sameAs");
const json = JSON.stringify(ORGANIZATION_JSON_LD);
assert.ok(!json.includes("undefined") && !json.includes("[]"), "no empty values");

// Every operator detail in the node is printed on /impressum.
const impressum = fs.readFileSync(path.join(__dirname, "..", "src", "pages", "impressum.tsx"), "utf8");
assert.ok(impressum.includes(`>${ORGANIZATION_ADDRESS.streetAddress}<`), "street as on the Impressum");
assert.ok(impressum.includes(`>${ORGANIZATION_ADDRESS.postalCode} ${ORGANIZATION_ADDRESS.addressLocality}`), "postcode and place");
assert.ok(impressum.includes(">Schweiz<") && ORGANIZATION_ADDRESS.addressCountry === "CH", "country");
assert.ok(impressum.includes(`mailto:${ORGANIZATION_EMAIL}`), "e-mail as on the Impressum");
assert.ok(impressum.includes(`>${FOUNDER_NAME}<`), "operator name");

// Absolute URLs for canonicals, og:url and JSON-LD come from the constant, never from
// the environment: a site-URL variable holding a Vercel host must not reach them.
process.env.NEXT_PUBLIC_SITE_URL = "https://example-preview.vercel.app";
assert.equal(SITE_URL, "https://www.buyauto.ch");
assert.equal(absoluteSiteUrl("/garage-xy"), "https://www.buyauto.ch/garage-xy");
assert.equal(absoluteSiteUrl("share-logo.jpg"), "https://www.buyauto.ch/share-logo.jpg", "a missing slash is added");
assert.equal(absoluteSiteUrl("https://cdn.example.org/a.webp"), "https://cdn.example.org/a.webp", "absolute URLs pass through");
assert.equal(absoluteSiteUrl("/embed/garage/xy?embedId=a%20b"), "https://www.buyauto.ch/embed/garage/xy?embedId=a%20b", "query kept");

// No page or component builds a public URL from that variable any more.
const srcDir = path.join(__dirname, "..", "src");
const offenders: string[] = [];
const walk = (dir: string) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name) && fs.readFileSync(full, "utf8").includes("NEXT_PUBLIC_SITE_URL")) {
      offenders.push(path.relative(srcDir, full));
    }
  }
};
walk(srcDir);
assert.deepEqual(offenders, [], "src must not read NEXT_PUBLIC_SITE_URL; use SITE_URL or absoluteSiteUrl");

console.log("test-entities: all assertions passed");
