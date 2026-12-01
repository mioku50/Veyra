/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server.js";
import { getAddress } from "viem";
import { ARC_OPENAPI_PATH, ARC_TRUST_API, VEYRA_ARC_PAY_TO } from "../lib/x402/trust-api/arc-mainnet.ts";
import { arcTrustApiOpenApi } from "../lib/x402/trust-api/arc-openapi.ts";
import {
  answerHistory,
  checkHistoryRequest,
  checkSelectRequest,
  historyPaymentOption,
  payeesMovedSinceSavedCheck,
  savedCheckKeysFor,
  selectAnswer,
} from "../lib/x402/trust-api/answers.ts";
import { setByoaClientForTesting } from "../lib/byoa/service.ts";
import type { MarketplaceSelection } from "../lib/counterparty-selection/marketplace.ts";
import { loadListedPayees, loadSavedCheckPayees } from "../lib/x402/trust-api/verdict.ts";
import type { EndpointObservationRow } from "../lib/x402/trust-api/observations.ts";
import {
  buildTrustApiCatalog,
  catalogContentForHash,
  TRUST_API_CATALOG_CONTENT_SHA256,
  TRUST_API_CATALOG_UPDATED_AT,
} from "../lib/x402/trust-api/catalog.ts";
import { createHash } from "node:crypto";
import { trustApiError } from "../lib/x402/trust-api/http.ts";
import { normalizeResourceUrl, resourceKeyFor, TrustApiError } from "../lib/x402/trust-api/resource.ts";
import { requirementsFromKinds, withTrustApiChallenge, withTrustApiPayment, type SupportedKind } from "../lib/x402/trust-api/seller.ts";
import { TRUST_API_PRICING } from "../lib/x402/trust-api/pricing.ts";
import { PREFLIGHT_BLOCKING_CODES, PREFLIGHT_PASS_DISCLAIMER } from "../lib/x402/trust-api/preflight.ts";
import { PREFLIGHT_MEANING_SENTENCE, VERDICT_PREFLIGHT_SCHEMA } from "../lib/x402/trust-api/preflight-schema.ts";
import { VEYRA_ARC_AGENT_ID, VEYRA_ORIGIN, veyraRegistrationFile } from "../lib/erc8004/veyra-registration.ts";
import { isVeyraItself } from "../lib/veyra-self.ts";
import { challengeSchemas } from "../lib/providers/x402-probe.ts";

/* ---- Circle's facilitators, stubbed at fetch ---- */

/* The Arc kind as Circle's mainnet facilitator published it on 27 September. */
const ARC_KIND: SupportedKind = {
  network: "eip155:5042",
  extra: {
    name: "GatewayWalletBatched",
    version: "1",
    verifyingContract: "0x77777777dcc4d5a8b6e418fd04d8997ef11000ee",
    minValiditySeconds: 604800,
    assets: [{ symbol: "USDC", address: "0x3600000000000000000000000000000000000000", decimals: 6 }],
  },
};
const BASE_KIND: SupportedKind = {
  network: "eip155:8453",
  extra: { ...ARC_KIND.extra, assets: [{ symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }] },
};
const SEPOLIA_KIND: SupportedKind = {
  network: "eip155:11155111",
  extra: { ...ARC_KIND.extra, verifyingContract: "0x0077777d7eba4688bdef3e311b846f25870a19b9", assets: [{ symbol: "USDC", address: "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238", decimals: 6 }] },
};
/* The twelve networks Circle's testnet facilitator published on 27 September,
   with their USDC. The challenge's size depends on how many there are. */
const TESTNET_KINDS: SupportedKind[] = ([
  ["eip155:11155111", "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238"],
  ["eip155:84532", "0x036cbd53842c5426634e7929541ec2318f3dcf7e"],
  ["eip155:43113", "0x5425890298aed601595a70ab815c96711a31bc65"],
  ["eip155:421614", "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d"],
  ["eip155:14601", "0x0ba304580ee7c9a980cf72e55f5ed2e9fd30bc51"],
  ["eip155:4801", "0x66145f38cbac35ca6f1dfb4914df98f1614aea88"],
  ["eip155:1328", "0x4fcf1784b31630811181f670aea7a7bef803eaed"],
  ["eip155:998", "0x2b3370ee501b4a559b57d449569354196457d8ab"],
  ["eip155:5042002", "0x3600000000000000000000000000000000000000"],
  ["eip155:11155420", "0x5fd84259d66cd46123540766be93dfe6d43130d7"],
  ["eip155:80002", "0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582"],
  ["eip155:1301", "0x31d0220469e10c4e71834a79b1f276d740d3768f"],
] as const).map(([network, usdc]) => ({
  network,
  extra: { ...SEPOLIA_KIND.extra, assets: [{ symbol: "USDC", address: usdc, decimals: 6 }] },
}));

const facilitatorCalls: string[] = [];
let settleStubbedPayment = false;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  facilitatorCalls.push(url);
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (url.endsWith("/v1/x402/supported")) {
    return json({ kinds: url.includes("testnet")
      ? TESTNET_KINDS.map((kind) => ({ scheme: "exact", ...kind }))
      : [{ scheme: "exact", ...ARC_KIND }, { scheme: "exact", ...BASE_KIND }] });
  }
  if (url.endsWith("/v1/x402/verify")) {
    return json(settleStubbedPayment ? { isValid: true } : { isValid: false, invalidReason: "stubbed" });
  }
  if (url.endsWith("/v1/x402/settle") && settleStubbedPayment) {
    return json({ success: true, transaction: "test-settlement", network: "eip155:5042" });
  }
  return new Response("not stubbed", { status: 599 });
}) as typeof fetch;

process.env.VEYRA_TRUST_API_PAY_TO = "0x1111111111111111111111111111111111111111";

/* ---- the accepts ---- */

{
  const PAY_TO = "0x2222222222222222222222222222222222222222";
  const onArc = requirementsFromKinds([ARC_KIND, BASE_KIND, SEPOLIA_KIND], {
    amount: "5000",
    payTo: PAY_TO,
    allowed: new Set(["eip155:5042"]),
    schema: ARC_TRUST_API.history.schema,
  });
  assert.equal(onArc.length, 1, "Arc alone, although the facilitator settles Base too");
  assert.deepEqual(
    { network: onArc[0].network, asset: onArc[0].asset, amount: onArc[0].amount, payTo: onArc[0].payTo },
    { network: "eip155:5042", asset: "0x3600000000000000000000000000000000000000", amount: "5000", payTo: PAY_TO },
  );
  assert.deepEqual(onArc[0].extra, { name: "GatewayWalletBatched", version: "1", verifyingContract: "0x77777777dcc4d5a8b6e418fd04d8997ef11000ee" },
    "The facilitator's own domain, echoed");
  assert.ok(onArc[0].outputSchema, "The schema travels in the challenge");
  const noUsdc = requirementsFromKinds([{ network: "eip155:5042", extra: { name: "GatewayWalletBatched" } }], {
    amount: "5000", payTo: PAY_TO, allowed: null,
  });
  assert.deepEqual(noUsdc, [], "A kind with no USDC asset is not offered");
}

/* ---- what is checked before any money moves ---- */

{
  const refused = (fn: () => unknown, code: string) => assert.throws(fn,
    (error: unknown) => error instanceof TrustApiError && error.code === code && error.status === 400, code);

  refused(() => checkHistoryRequest({}), "resource_required");
  assert.equal(checkHistoryRequest({ resource: "https://api.example.com/x", method: "GET" }).method, "GET");

  const withWallet = checkSelectRequest({ capability: "web_research", budgetUsdc: 1, requesterWallet: "0x1111111111111111111111111111111111111111" }, "testnets");
  assert.equal(withWallet.capability, "web_research", "The published `requesterWallet` no longer makes the engine refuse the request");
  refused(() => checkSelectRequest({ capability: "web_research", budgetUsdc: 1, requesterWallet: "nope" }, "testnets"), "requester_wallet_invalid");
  refused(() => checkSelectRequest({ capability: "web_research", budgetUsdc: 1, invented: true }, "testnets"), "client_derived_fields_forbidden");
  refused(() => checkSelectRequest({ capability: "web_research", budgetUsdc: 0 }, "arc"), "budget_invalid");

  assert.equal(checkSelectRequest({ capability: "web_research", budgetUsdc: 1 }, "arc").network, "eip155:5042", "On Arc the search defaults to Arc");
  assert.equal(checkSelectRequest({ capability: "web_research", budgetUsdc: 1, network: "base" }, "arc").network, "base", "Another network can still be asked for");
  assert.equal(checkSelectRequest({ capability: "web_research", budgetUsdc: 1 }, "testnets").network, undefined, "The testnet route keeps its own default");
}

/* ---- the seller, per rail ---- */

const paymentHeader = (network: string) => Buffer.from(JSON.stringify({ x402Version: 2, accepted: { network }, payload: {} })).toString("base64");
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(`https://veyra.test${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

{
  let served = 0;
  const arcHistory = withTrustApiPayment(async () => {
    served += 1;
    return new Response("{}") as never;
  }, { endpoint: ARC_TRUST_API.history.path, priceUsdc: ARC_TRUST_API.history.priceUsdc, description: "t", validate: checkHistoryRequest, rail: "arc" });

  const credit = await arcHistory(post(ARC_TRUST_API.history.path, { resource: "https://api.example.com/x" }, { "X-Veyra-Credit": `vcr_${"a".repeat(64)}` }));
  assert.equal(credit.status, 402);
  assert.equal((await credit.json()).error, "credits_not_accepted", "A testnet credit buys nothing on Arc mainnet");
  assert.equal(served, 0);

  const unpaid = await arcHistory(post(ARC_TRUST_API.history.path, { resource: "https://api.example.com/x" }));
  if (VEYRA_ARC_PAY_TO === null) {
    assert.equal(unpaid.status, 503, "Nothing is sold on Arc before there is a wallet to be paid to");
    assert.equal((await unpaid.json()).error, "payments_unavailable");
  } else {
    assert.equal(unpaid.status, 402);
    const challenge = await unpaid.json();
    assert.deepEqual(challenge.accepts.map((accept: { network: string }) => accept.network), ["eip155:5042"], "Arc only");
    assert.equal(challenge.accepts[0].payTo.toLowerCase(), VEYRA_ARC_PAY_TO.toLowerCase());
    assert.equal(challenge.freeAlternative.earnCredit, undefined, "No credit is offered where credits do not pay");
  }
  assert.equal(served, 0);
}

{
  let served = 0;
  const testnetSelect = withTrustApiPayment(async () => {
    served += 1;
    return new Response("{}") as never;
  }, {
    endpoint: "/api/x402/v1/select",
    priceUsdc: 0.02,
    description: "t",
    validate: (body) => checkSelectRequest(body, "testnets"),
  });

  facilitatorCalls.length = 0;
  const refused = await testnetSelect(post("/api/x402/v1/select", { capability: "web_research", budgetUsdc: 1, invented: true },
    { "PAYMENT-SIGNATURE": paymentHeader("eip155:11155111") }));
  assert.equal(refused.status, 400, "An unservable request is refused while it is unpaid");
  assert.equal((await refused.json()).error.code, "client_derived_fields_forbidden");
  assert.ok(!facilitatorCalls.some((url) => url.endsWith("/verify") || url.endsWith("/settle")), "Nothing was sent to be verified or settled");

  facilitatorCalls.length = 0;
  const checked = await testnetSelect(post("/api/x402/v1/select", {
    capability: "web_research", budgetUsdc: 1, requesterWallet: "0x1111111111111111111111111111111111111111",
  }, { "PAYMENT-SIGNATURE": paymentHeader("eip155:11155111") }));
  assert.equal(checked.status, 402, "A servable request goes on to the facilitator");
  assert.equal((await checked.json()).error, "payment_invalid");
  assert.ok(facilitatorCalls.some((url) => url.includes("gateway-api-testnet.circle.com") && url.endsWith("/verify")), "Verified by the testnet facilitator");
  assert.equal(served, 0);

  const challenge = await testnetSelect(post("/api/x402/v1/select", {}));
  assert.equal(challenge.status, 402, "An unpaid request is not checked: a probe with no body still gets the challenge");
  assert.equal((await challenge.json()).freeAlternative.earnCredit, "/api/x402/v1/outcomes");
}

/* ---- Arc history reads Arc mainnet USDC only ---- */

{
  /* The archive holds every network an endpoint offered. exa.ai's Base offer
     pays 0x6d6E…, its Arc offer 0xB98e…: read together, an honest seller
     looked like it had changed payee. */
  const basePayee = "0x6d6e000000000000000000000000000000000001";
  const arcPayee = "0xb98e000000000000000000000000000000000002";
  const resourceKey = "f".repeat(64);
  const row = (network: string, asset: string, payTo: string, probedAt: string): EndpointObservationRow => ({
    observation_id: probedAt, resource_key: resourceKey, resource_url: "https://api.example.com/search", method: "POST",
    network, candidate_id: null, observed_pay_to: payTo, observed_price_usdc: 0.01, observed_asset: asset,
    reachable: true, responded_with_402: true, challenge_parseable: true, challenge_transport: "header",
    http_status: 402, http_status_class: "4xx" as EndpointObservationRow["http_status_class"], latency_ms: 120,
    integrity_score: 90, catalog_drift: [], critical_failure: null,
    error_category: "none" as EndpointObservationRow["error_category"], probe_version: "test", probed_at: probedAt,
  });
  const arcUsdc = "0x3600000000000000000000000000000000000000";
  const baseUsdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const stored: EndpointObservationRow[] = [
    row("eip155:8453", baseUsdc, basePayee, "2026-11-20T10:00:00.000Z"),
    row("eip155:5042", arcUsdc, arcPayee, "2026-11-21T10:00:00.000Z"),
    row("eip155:8453", baseUsdc, basePayee, "2026-11-22T10:00:00.000Z"),
    row("eip155:5042", arcUsdc, arcPayee, "2026-11-23T10:00:00.000Z"),
    row("eip155:8453", baseUsdc, basePayee, "2026-11-24T10:00:00.000Z"),
  ];
  const asked: Array<{ network: string; asset: string } | undefined> = [];
  /* Filters the way the query does, so the test holds the route to the filter
     it asks for rather than to the rows a stub happens to return. */
  const loadObservations = async (_key: string, _limit?: number, option?: { network: string; asset: string }) => {
    asked.push(option);
    return stored.filter((candidate) => !option
      || (candidate.network === option.network && candidate.observed_asset === option.asset));
  };
  const historyRequest = () => post(ARC_TRUST_API.history.path, { resource: "https://api.example.com/search", method: "POST" });

  assert.deepEqual(historyPaymentOption("arc"), { network: "eip155:5042", asset: arcUsdc });
  assert.equal(historyPaymentOption("testnets"), undefined, "The testnet archive keeps reading every network");

  const onArc = await (await answerHistory(historyRequest(), "arc", { loadObservations })).json();
  assert.deepEqual(asked.at(-1), { network: "eip155:5042", asset: arcUsdc }, "Arc history asks for Arc USDC rows");
  assert.equal(onArc.observations, 2, "Only the Arc rows are counted");
  assert.equal(onArc.payee.current, arcPayee);
  assert.equal(onArc.payee.distinctSeen, 1);
  assert.deepEqual(onArc.changes.filter((change: { field: string }) => change.field === "pay_to"), [], "No payee change that never happened on Arc");

  const mixed = await (await answerHistory(historyRequest(), "testnets", { loadObservations })).json();
  assert.equal(asked.at(-1), undefined);
  assert.equal(mixed.observations, 5, "The testnet route is unchanged");

  const routeSource = readFileSync(new URL("../app/api/x402/v1/arc/history/route.ts", import.meta.url), "utf8");
  assert.match(routeSource, /answerHistory\(request, "arc"\)/, "The paid Arc route asks for the Arc rail");

  /* The free verdict sells this route "on Arc mainnet", which is now true. */
  const verdictRouteSource = readFileSync(new URL("../app/api/x402/v1/verdict/route.ts", import.meta.url), "utf8");
  assert.match(verdictRouteSource, /reason: "[^"]*Arc mainnet[^"]*"/);
}

/* ---- a GET reads the challenge, and is never charged ---- */

{
  /* The routes answer POST only, and a GET used to get a bare 405, so
     `circle services inspect`, which probes with GET unless told otherwise,
     reported both Arc routes as unavailable. */
  const terms = {
    endpoint: ARC_TRUST_API.history.path,
    priceUsdc: ARC_TRUST_API.history.priceUsdc,
    description: "t",
    schema: ARC_TRUST_API.history.schema,
    validate: checkHistoryRequest,
    rail: "arc" as const,
  };
  const arcHistoryGet = withTrustApiChallenge(terms);
  const get = (headers: Record<string, string> = {}) => new NextRequest(`https://veyra.test${terms.endpoint}`, { method: "GET", headers });

  facilitatorCalls.length = 0;
  const challenged = await arcHistoryGet(get());
  if (VEYRA_ARC_PAY_TO === null) {
    assert.equal(challenged.status, 503, "Nothing is offered before there is a wallet to be paid to");
  } else {
    assert.equal(challenged.status, 402, "A GET reads the same challenge a POST does");
    const decoded = JSON.parse(Buffer.from(challenged.headers.get("PAYMENT-REQUIRED") ?? "", "base64").toString("utf8")) as { accepts: Array<Record<string, any>> };
    assert.deepEqual(decoded.accepts.map((accept) => accept.network), ["eip155:5042"]);
    assert.equal(decoded.accepts[0].payTo.toLowerCase(), VEYRA_ARC_PAY_TO.toLowerCase());
    assert.equal(decoded.accepts[0].outputSchema.input.method, "POST", "And it says the answer takes a POST");
  }

  const paidByGet = await arcHistoryGet(get({ "PAYMENT-SIGNATURE": paymentHeader("eip155:5042") }));
  assert.equal(paidByGet.status, 405, "A payment sent with a GET is refused, since there is no body to answer");
  assert.equal(paidByGet.headers.get("Allow"), "POST");
  assert.match((await paidByGet.json()).message, /Nothing was charged/);
  assert.ok(!facilitatorCalls.some((url) => url.endsWith("/verify") || url.endsWith("/settle")), "A GET never reaches verify or settle");

  // Every paid route answers GET this way, with the terms its POST sells on.
  for (const path of [
    "app/api/x402/v1/arc/history/route.ts",
    "app/api/x402/v1/arc/select/route.ts",
    "app/api/x402/v1/history/route.ts",
    "app/api/x402/v1/select/route.ts",
    "app/api/x402/v1/clearance/route.ts",
  ]) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    assert.match(source, /export const GET = withTrustApiChallenge\(TERMS\);/, `${path} answers GET with the challenge`);
    assert.match(source, /export const POST = withTrustApiPayment\([\s\S]*, TERMS\);/, `${path} sells on the same terms`);
  }
}

/* ---- a challenge a Node buyer can read ---- */

for (const product of ["history", "select"] as const) {
  const route = withTrustApiPayment(async () => new Response("{}") as never, {
    endpoint: TRUST_API_PRICING[product].path,
    priceUsdc: TRUST_API_PRICING[product].priceUsdc,
    description: "t",
    schema: TRUST_API_PRICING[product].schema,
  });
  const challenge = await route(post(TRUST_API_PRICING[product].path, {}));
  assert.equal(challenge.status, 402);

  /* Node's fetch reads at most 16 KB of headers, and throws before the body.
     With the schema on each of twelve networks this header was about 20 KB. */
  const header = challenge.headers.get("PAYMENT-REQUIRED") ?? "";
  assert.ok(header.length > 0 && header.length < 12 * 1024, `${product}: the challenge header is ${header.length} bytes; a Node buyer must be able to read it`);
  const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { accepts: Array<Record<string, unknown>> };
  assert.equal(decoded.accepts.length, 12, "Every network the facilitator settles is still offered");
  assert.deepEqual(decoded.accepts.map((accept) => "outputSchema" in accept), [true, ...Array(11).fill(false)], "The schema rides once, on the first accept");
  const schemas = challengeSchemas(decoded.accepts);
  assert.ok(schemas.input && schemas.output, "A reader still finds both schemas");
}

/* ---- the catalogue ---- */

{
  const catalog = await buildTrustApiCatalog("https://veyra.test");
  const repeatCatalog = await buildTrustApiCatalog("https://veyra.test");
  const serialized = JSON.stringify(catalog).toLowerCase();
  assert.ok(!serialized.includes("0xdcf6"), "Public catalog must never advertise the testnet payee");
  assert.ok(!serialized.includes("/console/agent-api"), "Public catalog docsUrl must not point behind operator login");
  assert.deepEqual(catalog.economics, { free: [TRUST_API_PRICING.verdict.path] });

  const paths = catalog.items.map((item) => item.metadata.path);
  assert.ok(paths.includes(TRUST_API_PRICING.verdict.path), "Free verdict remains in public catalog");
  for (const deprecated of ["/api/x402/v1/clearance", "/api/x402/v1/history", "/api/x402/v1/select", "/api/x402/v1/outcomes"]) {
    assert.ok(!paths.includes(deprecated), `Deprecated/testnet item ${deprecated} must stay out of public catalog`);
  }

  const arcItems = catalog.items.filter((item) => item.metadata.path.startsWith("/api/x402/v1/arc/"));
  assert.equal(arcItems.length, VEYRA_ARC_PAY_TO === null ? 0 : 2, "Arc items are listed only once there is a wallet to be paid to");
  assert.equal("erc8004" in catalog, VEYRA_ARC_AGENT_ID !== null, "The identity is named back only once it exists");

  const openApiPaths = arcTrustApiOpenApi().paths as Record<string, Record<string, unknown>>;
  for (const [index, item] of catalog.items.entries()) {
    assert.equal(item.lastUpdated, TRUST_API_CATALOG_UPDATED_AT);
    assert.equal(item.lastUpdated, repeatCatalog.items[index]?.lastUpdated, "lastUpdated stays stable across calls");
    assert.equal(item.metadata.provider.docsUrl, `https://veyra.test${ARC_OPENAPI_PATH}`);
    for (const accept of item.accepts) {
      assert.equal(accept.network, "eip155:5042");
      if (VEYRA_ARC_PAY_TO) {
        assert.equal(accept.payTo.toLowerCase(), VEYRA_ARC_PAY_TO.toLowerCase());
      }
    }
    if (item.metadata.path.startsWith("/api/x402/v1/arc/")) {
      const pathEntry = openApiPaths[item.metadata.path];
      const methodKey = item.metadata.method.toLowerCase();
      assert.ok(pathEntry && methodKey in pathEntry);
      assert.ok("x-payment-info" in (pathEntry[methodKey] as Record<string, unknown>));
    }
  }

  /* lastUpdated is a promise about the content: recomputed here, so a price,
     accept or schema change cannot ship under the old date. */
  const canonical = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value as object).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
      : value;
  const contentHash = createHash("sha256").update(JSON.stringify(canonical(catalogContentForHash(catalog)))).digest("hex");
  assert.equal(contentHash, TRUST_API_CATALOG_CONTENT_SHA256,
    `The catalogue content changed: update TRUST_API_CATALOG_UPDATED_AT and the hash together (new hash ${contentHash}).`);
  assert.ok(Date.parse(TRUST_API_CATALOG_UPDATED_AT) <= Date.now(), "lastUpdated is not in the future");
  assert.match(TRUST_API_CATALOG_UPDATED_AT, /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);

  const verdictRouteSource = readFileSync(new URL("../app/api/x402/v1/verdict/route.ts", import.meta.url), "utf8");
  assert.ok(!verdictRouteSource.includes("/api/x402/v1/clearance"));
  assert.ok(!verdictRouteSource.includes("TRUST_API_PRICING.clearance"));
  assert.ok(verdictRouteSource.includes("ARC_TRUST_API.history"));
}

/* ---- Veyra, never its own candidate ---- */

assert.ok(isVeyraItself({ resource: `${VEYRA_ORIGIN}/api/x402/v1/arc/select` }));
assert.ok(isVeyraItself({ resource: "https://veyras.vercel.app/api/x402/v1/arc/history" }));
assert.ok(!isVeyraItself({ resource: "https://api.example.com/v1/x", payTo: "0x3333333333333333333333333333333333333333" }));
assert.ok(!isVeyraItself({ resource: "not a url" }));
if (VEYRA_ARC_PAY_TO) assert.ok(isVeyraItself({ resource: "https://elsewhere.example/x", payTo: VEYRA_ARC_PAY_TO.toUpperCase() }), "Or by its wallet, on any host");

/* ---- the registration file, once Veyra sells on Arc ---- */

{
  const selling = veyraRegistrationFile(null, "0x2222222222222222222222222222222222222222");
  assert.equal(selling.x402Support, true);
  assert.deepEqual(selling.services.map((service) => service.name), ["web", "mcp", "x402", "OpenAPI"]);
  assert.ok(selling.services.every((service) => service.endpoint.startsWith(`${VEYRA_ORIGIN}/`)));
  assert.ok(selling.services.some((service) => service.endpoint === `${VEYRA_ORIGIN}${ARC_OPENAPI_PATH}`));
  assert.match(selling.description, /0\.005 USDC/);
  assert.match(selling.description, /0\.02 USDC/);
  assert.match(selling.description, /signs no clearance there/);
  assert.doesNotMatch(selling.description, /no paid service/);
}

/* ---- the OpenAPI document ---- */

{
  const document = arcTrustApiOpenApi();
  assert.equal(document.openapi, "3.1.0");
  assert.deepEqual(
    Object.keys(document.paths).sort(),
    [TRUST_API_PRICING.verdict.path, ...Object.values(ARC_TRUST_API).map((entry) => entry.path)].sort(),
    "The free verdict is documented beside the paid routes",
  );
  for (const entry of Object.values(ARC_TRUST_API)) {
    const { get, post: operation } = (document.paths as Record<string, any>)[entry.path];
    assert.ok("PAYMENT-REQUIRED" in get.responses[402].headers);
    assert.equal(get.responses[405].headers.Allow.schema.const, "POST");
    assert.equal(operation.parameters[0].name, "PAYMENT-SIGNATURE");
    assert.deepEqual(operation.requestBody.content["application/json"].schema, entry.schema.input, "The request it documents is the one the route checks");
    assert.deepEqual(operation.responses[200].content["application/json"].schema, entry.schema.output);
    assert.equal(operation["x-payment-info"].network, "eip155:5042");
    assert.equal(operation["x-payment-info"].priceUsdc, entry.priceUsdc);
    assert.match(operation.responses[502].description, /uncertain outcome/);
    const serviceUnavailable = operation.responses[503];
    assert.ok("PAYMENT-RESPONSE" in serviceUnavailable.headers);
    const cases = serviceUnavailable.content["application/json"].examples;
    assert.deepEqual(cases.beforeSettlement.value, get.responses[503].content["application/json"].example);
    assert.equal(cases.beforeSettlement.value.error, "payments_unavailable");
    assert.equal(cases.afterSettlement.value.error.code, "unavailable");
  }
  assert.match(document.info.description, /no idempotency key/);

  /* The free verdict: documented, free, and saying what pass means. */
  const verdictOperation = (document.paths as Record<string, any>)[TRUST_API_PRICING.verdict.path].post;
  assert.ok(verdictOperation, "POST /api/x402/v1/verdict is documented");
  assert.ok(!("x-payment-info" in verdictOperation), "The verdict is free: no payment terms");
  assert.deepEqual(verdictOperation.security, []);
  assert.equal(PREFLIGHT_MEANING_SENTENCE, PREFLIGHT_PASS_DISCLAIMER, "One sentence for what pass means, everywhere");
  assert.ok(verdictOperation.description.includes(PREFLIGHT_MEANING_SENTENCE));
  assert.ok(document.info.description.includes(PREFLIGHT_MEANING_SENTENCE));
  assert.match(verdictOperation.description, /not an endorsement/);
  const verdictPreflight = verdictOperation.responses[200].content["application/json"].schema.properties.preflight;
  assert.deepEqual(verdictPreflight, document.components.schemas.VerdictPreflight);
  assert.deepEqual(verdictPreflight.properties.checks.items, document.components.schemas.PreflightCheck);
  assert.deepEqual([...document.components.schemas.PreflightCheck.properties.code.enum], [...PREFLIGHT_BLOCKING_CODES],
    "The published code list is the engine's, in its order");
  assert.match(verdictPreflight.description, /not an endorsement/);
  for (const status of [422, 502]) {
    const schema = verdictOperation.responses[status].content["application/json"].schema;
    assert.deepEqual(schema, document.components.schemas.RefusalWithPreflight, `${status} carries a preflight`);
    assert.ok(schema.required.includes("preflight"));
  }
  for (const status of [400, 429, 503]) {
    const schema = verdictOperation.responses[status].content["application/json"].schema;
    assert.ok(!("preflight" in schema.properties), `${status} is never a verdict`);
  }
  assert.match(verdictOperation.responses[503].description, /not a pass/);
  /* Every published 200 property survives into the public verdict. */
  assert.ok(TRUST_API_PRICING.verdict.schema.output.properties.preflight === VERDICT_PREFLIGHT_SCHEMA);
  assert.ok(!("requesterWallet" in ARC_TRUST_API.select.schema.input.properties), "No clearance, so no wallet to name for one");
}

/* ---- the public Agent API document: no credentialed route presented as anonymous ---- */

{
  const spec = JSON.parse(readFileSync(new URL("../public/openapi/veyra-agent-api-v1.json", import.meta.url), "utf8")) as {
    security?: unknown[];
    components: { securitySchemes: Record<string, unknown> };
    paths: Record<string, Record<string, any>>;
  };
  const AUTHENTICATES = /\b(authenticateSelectionRequest|authenticateExecutionCaller|authenticateMachineRequest|requireOwnerSession)\(/;
  const handlerSource = (source: string, method: string) => {
    const start = source.search(new RegExp(`export (async )?function ${method}\\b|export const ${method}\\b`));
    if (start < 0) return null;
    const next = source.slice(start + 1).search(/\nexport /);
    return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
  };
  let checked = 0;
  for (const [path, item] of Object.entries(spec.paths)) {
    if ("$ref" in item) continue;
    const file = new URL(`../app${path.replace(/\{([^}]+)\}/g, "[$1]")}/route.ts`, import.meta.url);
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      continue; // documented elsewhere than a route file of the same shape
    }
    for (const [method, operation] of Object.entries(item)) {
      const handler = handlerSource(source, method.toUpperCase());
      if (!handler) continue;
      const security = operation.security ?? spec.security;
      if (AUTHENTICATES.test(handler)) {
        checked += 1;
        assert.ok(Array.isArray(security) && security.length > 0,
          `${method.toUpperCase()} ${path} authenticates its caller, so it must not declare security []`);
        assert.ok(operation.responses?.["401"], `${method.toUpperCase()} ${path} answers 401, so it must document it`);
        for (const requirement of security as Array<Record<string, unknown>>) {
          for (const scheme of Object.keys(requirement)) {
            assert.ok(scheme in spec.components.securitySchemes, `${path}: scheme ${scheme} is defined`);
          }
        }
      }
      if (/status:\s*401\b|,\s*401\s*\)/.test(handler)) {
        assert.ok(operation.responses?.["401"], `${method.toUpperCase()} ${path} can answer 401, so it must document it`);
      }
    }
  }
  assert.ok(checked >= 8, `the credentialed selection and execution routes were found (${checked})`);
  for (const [path, method] of [
    ["/api/trust/v1/counterparties/select", "post"],
    ["/api/trust/v1/selections/{selectionId}/clearance", "post"],
    ["/api/execution/v1/prepare", "post"],
    ["/api/execution/v1/{executionId}/execute", "post"],
    ["/api/execution/v1/autopilot", "post"],
  ] as const) {
    const operation = spec.paths[path][method];
    assert.notDeepEqual(operation.security, [], `${path} is not anonymous`);
    assert.match(operation.responses["401"].description, /\/api\/x402\/v1\/arc\/select/, `${path} points at the account-free route`);
  }
  assert.deepEqual(spec.paths[TRUST_API_PRICING.verdict.path], {
    $ref: `${ARC_OPENAPI_PATH}#/paths/${TRUST_API_PRICING.verdict.path.replaceAll("/", "~1")}`,
  }, "The free verdict is referenced from the canonical Arc document");
}

/* A failed answer still carries the receipt when the facilitator already
   accepted the payment. All facilitator responses here come from the stub. */
if (VEYRA_ARC_PAY_TO !== null) {
  const entry = ARC_TRUST_API.history;
  const route = withTrustApiPayment(async () => trustApiError(new Error("test answer failure")), {
    endpoint: entry.path,
    priceUsdc: entry.priceUsdc,
    description: entry.description,
    validate: checkHistoryRequest,
    rail: "arc",
  });
  settleStubbedPayment = true;
  try {
    const response = await route(post(entry.path, { resource: "https://api.example.com/x" }, {
      "PAYMENT-SIGNATURE": paymentHeader("eip155:5042"),
    }));
    const documented = arcTrustApiOpenApi().paths[entry.path].post.responses[503];
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), documented.content["application/json"].examples.afterSettlement.value);
    assert.equal(response.headers.get("X-Veyra-Paid-With"), "usdc");
    const receipt = Buffer.from(response.headers.get("PAYMENT-RESPONSE") ?? "", "base64");
    assert.equal(JSON.parse(receipt.toString("utf8")).transaction, "test-settlement");
  } finally {
    settleStubbedPayment = false;
  }
}


/* ---- the select allowlist leaves out a payee Veyra's saved check contradicts ---- */

{
  const payeeA = "0x" + "a".repeat(40);
  const payeeB = "0x" + "b".repeat(40);
  const payeeC = "0x" + "c".repeat(40);
  const candidate = (resource: string, payTo: string) => ({
    marketplace: { resource, method: "POST", payTo, network: "eip155:5042", priceUsdc: 0.1 },
    probe: { reachable: true, respondedWith402: true, criticalFailure: null, catalogDrift: [] },
  });
  /* The catalogue and the live 402 both moved to B (so no payto_changed
     drift), while Veyra's last saved check saw A: the verdict blocks B with
     payto_differs_from_last_check, so the allowlist must not hold B. */
  const selection = {
    requestedBudgetUsdc: 1,
    candidates: [
      candidate("https://moved.example/api", payeeB),
      candidate("https://steady.example/api/", payeeC),
      candidate("https://new.example/api", payeeA),
    ],
  } as unknown as MarketplaceSelection;
  const movedKey = resourceKeyFor("POST", normalizeResourceUrl("https://moved.example/api"));
  const steadyIndexKey = resourceKeyFor("POST", "https://steady.example/api/");
  assert.deepEqual(savedCheckKeysFor("https://steady.example/api/", "POST"),
    [resourceKeyFor("POST", "https://steady.example/api"), steadyIndexKey], "the verdict key and the index key, slash kept");
  assert.deepEqual(savedCheckKeysFor("https://steady.example/api/", "PUT"), []);

  const asked: string[][] = [];
  /* No catalogue listing for any of them here: the listings are read as well (see below). */
  const noListings = async () => new Map<string, string>();
  const excluded = await payeesMovedSinceSavedCheck(selection, async (keys) => {
    asked.push([...keys]);
    return new Map([[movedKey, payeeA], [steadyIndexKey, payeeC]]);
  }, noListings);
  assert.equal(asked.length, 1, "one lookup for every candidate");
  assert.ok(asked[0].includes(steadyIndexKey));
  assert.deepEqual([...excluded], [payeeB]);
  const answer = selectAnswer(selection, { onArc: true, unsigned: false }, excluded) as {
    circlePolicyCommand?: { targets: string[] } | null;
  };
  const targetsOf = (value: typeof answer) => value.circlePolicyCommand?.targets.map((target) => target.toLowerCase());
  assert.deepEqual(targetsOf(answer), [payeeC, payeeA], "B is left out; a steady payee and one with no saved check stay");
  assert.deepEqual(targetsOf(selectAnswer(selection, { onArc: true, unsigned: false }) as typeof answer),
    [payeeB, payeeC, payeeA], "without exclusions nothing changes");

  // Saved checks that cannot be read leave every payee out: the allowlist fails closed.
  for (const failing of [async () => null, async () => { throw new Error("store down"); }]) {
    const all = await payeesMovedSinceSavedCheck(selection, failing, noListings);
    assert.deepEqual([...all].sort(), [payeeA, payeeB, payeeC].sort());
    assert.equal((selectAnswer(selection, { onArc: true, unsigned: false }, all) as typeof answer).circlePolicyCommand, null);
    // So do catalogue listings that cannot be read (A3-S2).
    const unlisted = await payeesMovedSinceSavedCheck(selection, async () => new Map(), failing);
    assert.deepEqual([...unlisted].sort(), [payeeA, payeeB, payeeC].sort());
  }
  // A catalogue listing that names another payee leaves the live one out, as the verdict blocks it (payto_differs_from_catalog).
  const listedElsewhere = await payeesMovedSinceSavedCheck(selection, async () => new Map(),
    async () => new Map([[steadyIndexKey, payeeA]]));
  assert.deepEqual([...listedElsewhere], [payeeC]);

  // The loader reads the saved checks that saw a payee, newest first, the first row per key.
  type Op = unknown[];
  const ops: Op[] = [];
  const rows = [
    { resource_key: movedKey, live_payee: getAddress(payeeA), checked_at: "2026-11-30T00:00:00Z" },
    { resource_key: movedKey, live_payee: payeeB, checked_at: "2026-11-20T00:00:00Z" },
    { resource_key: steadyIndexKey, live_payee: "not-an-address", checked_at: "2026-11-29T00:00:00Z" },
    { resource_key: steadyIndexKey, live_payee: payeeC, checked_at: "2026-11-28T00:00:00Z" },
  ];
  const store = (answerWith: { data: unknown; error: unknown }) => ({
    from: (table: string) => {
      ops.push(["from", table]);
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "in", "not", "order", "limit"]) {
        builder[op] = (...args: unknown[]) => {
          ops.push([op, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answerWith).then(resolve);
      return builder;
    },
  }) as never;
  setByoaClientForTesting(store({ data: rows, error: null }));
  try {
    const saved = await loadSavedCheckPayees([movedKey, steadyIndexKey, movedKey]);
    assert.deepEqual([...(saved ?? new Map()).entries()], [[movedKey, payeeA]], "the newest row per key decides; an unreadable newest row is not replaced by an older one");
    assert.deepEqual(ops.find((op) => op[0] === "from"), ["from", "arc_offer_checks"]);
    assert.deepEqual(ops.find((op) => op[0] === "in"), ["in", "resource_key", [movedKey, steadyIndexKey]]);
    assert.deepEqual(ops.find((op) => op[0] === "not"), ["not", "live_payee", "is", null]);
    assert.deepEqual(ops.find((op) => op[0] === "order"), ["order", "checked_at", { ascending: false }]);
  } finally {
    setByoaClientForTesting(null);
  }
  setByoaClientForTesting(store({ data: null, error: { code: "57014" } }));
  try {
    assert.equal(await loadSavedCheckPayees([movedKey]), null, "a failed read is reported, never an empty answer");
  } finally {
    setByoaClientForTesting(null);
  }
  assert.deepEqual([...((await loadSavedCheckPayees([])) ?? new Map()).entries()], []);

  // The listings loader reads Veyra's Arc index, one row per key, and names a failed read.
  ops.length = 0;
  setByoaClientForTesting(store({ data: [
    { resource_key: movedKey, listed_payee: getAddress(payeeA) },
    { resource_key: steadyIndexKey, listed_payee: "not-an-address" },
    { resource_key: "f".repeat(64), listed_payee: payeeB },
  ], error: null }));
  try {
    const listed = await loadListedPayees([movedKey, steadyIndexKey, movedKey]);
    assert.deepEqual([...(listed ?? new Map()).entries()], [[movedKey, payeeA]], "lowercased; unreadable and unasked rows are skipped");
    assert.deepEqual(ops.find((op) => op[0] === "from"), ["from", "arc_offer_index"]);
    assert.deepEqual(ops.find((op) => op[0] === "in"), ["in", "resource_key", [movedKey, steadyIndexKey]]);
  } finally {
    setByoaClientForTesting(null);
  }
  setByoaClientForTesting(store({ data: null, error: { code: "57014" } }));
  try {
    assert.equal(await loadListedPayees([movedKey]), null, "a failed read is reported, never an empty answer");
  } finally {
    setByoaClientForTesting(null);
  }
  assert.deepEqual([...((await loadListedPayees([])) ?? new Map()).entries()], []);
}

console.log("arc trust api: all assertions passed");
