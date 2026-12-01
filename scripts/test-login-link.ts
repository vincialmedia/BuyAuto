/**
 * One-time login links in our emails (supabase/functions/_shared/loginLink.ts)
 * and the welcome email's button per signup source:
 * `npx tsx scripts/test-login-link.ts`. Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import {
  LOGIN_LINK_BATCH_BUDGET_MS,
  LOGIN_LINK_TIMEOUT_MS,
  buildLoginLink,
  createLoginLinkBatch,
  plainLink,
  type LoginLinkAdminClient,
} from "../supabase/functions/_shared/loginLink";
import { buildUserEmail, readSignupSource, welcomeButton } from "../supabase/functions/welcome-email/logic";
import { resolveAuthNext } from "../src/lib/buyauto/authRedirect";

const SITE = "https://www.buyauto.ch";
const USER = { id: "user-1", email: "Seller@Example.test", email_confirmed_at: "2030-01-01T00:00:00Z" };
const HASH = "0f".repeat(28);
const PATH = "/dashboard/messages/conv-1";

type FakeOptions = {
  user?: { id: string; email: string | null; email_confirmed_at?: string | null } | null;
  userError?: unknown;
  linkError?: unknown;
  linkThrows?: boolean;
  delayMs?: number;
  hashedToken?: string | null;
  verificationType?: string;
};

function fakeAdmin(options: FakeOptions = {}) {
  const calls = { getUserById: [] as string[], generateLink: [] as Array<{ type: string; email: string }> };
  const admin: LoginLinkAdminClient = {
    auth: {
      admin: {
        async getUserById(id) {
          calls.getUserById.push(id);
          const user = options.user === undefined ? (id === USER.id ? USER : null) : options.user;
          return { data: { user }, error: options.userError ?? null };
        },
        async generateLink(params) {
          calls.generateLink.push(params);
          if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
          if (options.linkThrows) throw new Error("network down");
          if (options.linkError) return { data: { properties: null }, error: options.linkError };
          return {
            data: {
              properties: {
                hashed_token: options.hashedToken === undefined ? HASH : options.hashedToken,
                verification_type: options.verificationType ?? "magiclink",
              },
            },
            error: null,
          };
        },
      },
    },
  };
  return { admin, calls };
}

const build = (admin: LoginLinkAdminClient, extra: Partial<Parameters<typeof buildLoginLink>[0]> = {}) =>
  buildLoginLink({ admin, siteUrl: SITE, userId: USER.id, recipientEmail: "seller@example.test", path: PATH, ...extra });

async function main() {
  // The helper logs each fallback; keep the test output to the result.
  console.warn = () => {};

  // Working generateLink: a login link to /auth/confirm for the account's own auth email.
  {
    const { admin, calls } = fakeAdmin();
    const link = await build(admin);
    assert.equal(link, `${SITE}/auth/confirm?token_hash=${HASH}&type=magiclink&next=%2Fdashboard%2Fmessages%2Fconv-1`);
    assert.deepEqual(calls.getUserById, [USER.id]);
    assert.deepEqual(calls.generateLink, [{ type: "magiclink", email: USER.email }]);
    // What /auth/confirm reads from it.
    const url = new URL(link);
    assert.equal(url.searchParams.get("token_hash"), HASH);
    assert.equal(url.searchParams.get("type"), "magiclink");
    assert.equal(resolveAuthNext(url.searchParams.get("next"), SITE), PATH);
  }

  // A draft link keeps its own query.
  {
    const { admin } = fakeAdmin();
    const link = await build(admin, { path: "/inserat-erstellen?draft=d-1" });
    assert.equal(resolveAuthNext(new URL(link).searchParams.get("next"), SITE), "/inserat-erstellen?draft=d-1");
  }

  // Failing generateLink, in every way: the plain link.
  for (const options of [
    { linkError: { message: "rate limited", status: 429 } },
    { linkThrows: true },
    { hashedToken: null },
    { hashedToken: "" },
    { hashedToken: "not a token!" },
    { verificationType: "signup" },
    { userError: { message: "not found" } },
    { user: null },
    { user: { id: USER.id, email: null } },
  ] satisfies FakeOptions[]) {
    const { admin } = fakeAdmin(options);
    assert.equal(await build(admin), `${SITE}${PATH}`, JSON.stringify(options));
  }

  // Slow generateLink: the email is not held up past the time limit.
  {
    const { admin } = fakeAdmin({ delayMs: 400 });
    const started = Date.now();
    const link = await build(admin, { timeoutMs: 50 });
    const elapsed = Date.now() - started;
    assert.equal(link, `${SITE}${PATH}`);
    assert.ok(elapsed < 300, `fell back after ${elapsed} ms`);
  }
  assert.equal(LOGIN_LINK_TIMEOUT_MS, 3000);

  // Never for an unconfirmed account: Supabase would treat the link as the confirmation and drop the
  // password set at sign-up. generateLink isn't even called.
  for (const email_confirmed_at of [null, undefined, ""]) {
    const { admin, calls } = fakeAdmin({ user: { id: USER.id, email: USER.email, email_confirmed_at } });
    assert.equal(await build(admin), `${SITE}${PATH}`, String(email_confirmed_at));
    assert.equal(calls.generateLink.length, 0);
  }

  // Never for another recipient (a garage contact address, a profile email that differs).
  {
    const { admin, calls } = fakeAdmin();
    assert.equal(await build(admin, { recipientEmail: "contact@garage.test" }), `${SITE}${PATH}`);
    assert.equal(calls.generateLink.length, 0);
  }
  {
    const { admin, calls } = fakeAdmin();
    assert.equal(await build(admin, { recipientEmail: "" }), `${SITE}${PATH}`);
    assert.equal(calls.getUserById.length, 0);
    assert.equal(calls.generateLink.length, 0);
  }
  {
    const { admin, calls } = fakeAdmin();
    assert.equal(await build(admin, { userId: "" }), `${SITE}${PATH}`);
    assert.equal(calls.generateLink.length, 0);
  }

  // A batch (the draft reminder run): after one time-out the rest gets plain links at once.
  {
    const { admin, calls } = fakeAdmin({ delayMs: 400 });
    const linkFor = createLoginLinkBatch({ admin, siteUrl: SITE, timeoutMs: 50 });
    const params = { userId: USER.id, recipientEmail: USER.email, path: PATH };
    assert.equal(await linkFor(params), `${SITE}${PATH}`);
    const started = Date.now();
    assert.equal(await linkFor(params), `${SITE}${PATH}`);
    assert.equal(await linkFor(params), `${SITE}${PATH}`);
    assert.ok(Date.now() - started < 30, "no more waiting after the time-out");
    assert.equal(calls.generateLink.length, 1);
  }
  // …and once the time spent waiting adds up to the budget.
  {
    const { admin, calls } = fakeAdmin({ delayMs: 20 });
    const linkFor = createLoginLinkBatch({ admin, siteUrl: SITE, timeoutMs: 1000, budgetMs: 50 });
    const params = { userId: USER.id, recipientEmail: USER.email, path: PATH };
    const links = [];
    for (let i = 0; i < 6; i++) links.push(await linkFor(params));
    assert.ok(links[0].includes("/auth/confirm?token_hash="), "first links are login links");
    assert.equal(links[5], `${SITE}${PATH}`);
    assert.ok(calls.generateLink.length < 6 && calls.generateLink.length >= 2, `minted ${calls.generateLink.length}`);
  }
  // A healthy run keeps minting.
  {
    const { admin, calls } = fakeAdmin();
    const linkFor = createLoginLinkBatch({ admin, siteUrl: SITE });
    for (let i = 0; i < 5; i++) {
      assert.ok((await linkFor({ userId: USER.id, recipientEmail: USER.email, path: PATH })).includes("token_hash="));
    }
    assert.equal(calls.generateLink.length, 5);
    assert.equal(LOGIN_LINK_BATCH_BUDGET_MS, 20_000);
  }

  // Unsafe paths never leave the site.
  {
    const { admin } = fakeAdmin();
    const link = await build(admin, { path: "//evil.test" });
    assert.equal(new URL(link).searchParams.get("next"), "/");
    assert.equal(plainLink(SITE, "//evil.test"), `${SITE}/`);
    assert.equal(plainLink(SITE, "/\\evil.test"), `${SITE}/`);
  }

  // Welcome email: the button per signup source, with the login link in its href.
  const cases: Array<[Parameters<typeof readSignupSource>[0], string, string]> = [
    [{ raw_user_meta_data: { signup_source: "listing_wizard" } }, "Inserat fertigstellen", "/inserat-erstellen"],
    [{ raw_app_meta_data: { signup_source: "listing_message" } }, "Zu deinen Nachrichten", "/dashboard/messages"],
    [{ user_metadata: { signup_source: "listing_wizard" } }, "Inserat fertigstellen", "/inserat-erstellen"],
    [{ app_metadata: { signup_source: "listing_message" } }, "Zu deinen Nachrichten", "/dashboard/messages"],
    // App metadata (server-written) wins over user metadata.
    [
      { raw_app_meta_data: { signup_source: "listing_message" }, raw_user_meta_data: { signup_source: "listing_wizard" } },
      "Zu deinen Nachrichten",
      "/dashboard/messages",
    ],
    [{ raw_user_meta_data: { role: "garage" } }, "Zum Dashboard", "/dashboard"],
    [{ raw_user_meta_data: { signup_source: "something_else" } }, "Zum Dashboard", "/dashboard"],
    [{}, "Zum Dashboard", "/dashboard"],
    [null, "Zum Dashboard", "/dashboard"],
  ];
  for (const [record, label, path] of cases) {
    const button = welcomeButton(readSignupSource(record));
    assert.deepEqual(button, { label, path }, JSON.stringify(record));

    const { admin } = fakeAdmin();
    const buttonUrl = await build(admin, { path: button.path });
    const email = buildUserEmail({ name: "Max", buttonLabel: button.label, buttonUrl });
    assert.equal(email.subject, "Willkommen bei BuyAuto – E-Mail bestätigt");
    const href = /<a href="([^"]+)" class="button">([^<]+)<\/a>/.exec(email.html);
    assert.ok(href, "button rendered");
    assert.equal(href[2], label);
    const decodedHref = href[1].replaceAll("&amp;", "&");
    assert.equal(decodedHref, buttonUrl);
    assert.equal(resolveAuthNext(new URL(decodedHref).searchParams.get("next"), SITE), path);
    assert.ok(!email.html.includes("Jetzt einloggen"));
  }

  // When generateLink fails, the welcome button is the plain link.
  {
    const { admin } = fakeAdmin({ linkError: { message: "boom" } });
    const buttonUrl = await build(admin, { path: "/dashboard" });
    const email = buildUserEmail({ name: "<b>Max</b>", buttonLabel: "Zum Dashboard", buttonUrl });
    assert.ok(email.html.includes(`<a href="${SITE}/dashboard" class="button">Zum Dashboard</a>`));
    assert.ok(email.html.includes("Hallo &lt;b&gt;Max&lt;/b&gt;,"));
  }

  console.log("test-login-link: all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
