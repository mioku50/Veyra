/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { setByoaClientForTesting } from "../lib/byoa/service.ts";
import {
  ARC_INDEX_PAGE_SIZE,
  ARC_INDEX_WINDOW_ROW_CAP,
  checkArcListing,
  indexArcListings,
  listArcOfferIndex,
  readArcOfferIndexSummary,
  summarizeArcOfferIndex,
} from "../lib/discovery/arc-offer-index.ts";
import { readBazaar, readCircleCatalogue } from "../lib/discovery/catalogues.ts";
import type { OfferInput } from "../lib/discovery/offers.ts";
import { ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../lib/wallet/arc.ts";

const now = new Date("2026-11-20T01:00:00Z");
const payee = "0x0000000000000000000000000000000000000009";
const otherPayee = "0x0000000000000000000000000000000000000008";
const accept = {
  scheme: "exact",
  network: ARC_MAINNET_NETWORK,
  asset: ARC_MAINNET_USDC_ADDRESS,
  amount: "12000",
  payTo: payee,
  maxTimeoutSeconds: 60,
};
const resource = "https://example.com/premium/search";
const item = { resource, metadata: { method: "POST" }, accepts: [accept] };

function offer(change: Partial<OfferInput> = {}): OfferInput {
  return {
    resource, method: "POST", provider: null, description: null,
    accepts: [{ network: ARC_MAINNET_NETWORK, amountAtomic: "12000", payTo: payee, rail: "wallet", quotableByVeyra: true }],
    declaredPriceUsd: null, erc8004: null, listing: { source: "circle", listedAt: null },
    ...change,
  };
}

test("catalogue inputs merge by canonical URL and HTTP method, publishing only stable public Arc listings", () => {
  const changed = offer({ resource: "https://EXAMPLE.com/premium/search#docs", listing: { source: "bazaar", listedAt: null } });
  changed.accepts[0].amountAtomic = "19999";
  const filtered = [
    offer({ resource: resource + "?token=public-example" }),
    offer({ resource: "https://user:pass@example.com/path" }),
    offer({ resource: "https://example.com/%7Bid%7D" }),
    offer({ resource: "https://127.0.0.1/local" }),
    offer({ resource: "http://example.com/path" }),
    offer({ resource: "https://node.internal/path" }),
    offer({ resource: "https://base.example.com/premium/search", accepts: [{ ...offer().accepts[0], network: "eip155:8453" }] }),
  ];
  const rows = indexArcListings([changed, offer(), offer({ method: "GET" }), offer({ resource: resource + "/" }), ...filtered], now.toISOString());
  assert.equal(rows.length, 3);
  assert(rows.some((row) => row.resource === resource + "/"));
  const post = rows.find((row) => row.method === "POST");
  assert(post);
  assert.deepEqual(post.sources, ["circle", "bazaar"]);
  assert.equal(post.listed_amount, "12000");
  assert.equal(post.resource, resource);
  assert.equal(post.listed_at, now.toISOString());
  assert.notEqual(rows[0].resource_key, rows[1].resource_key);
});

test("Circle reads beyond its live-lookup cap and keeps completed pages on an interrupted inventory read", async () => {
  const options = {
    networks: [ARC_MAINNET_NETWORK],
    fetchImpl: async (url: RequestInfo | URL) => {
      const offset = Number(new URL(String(url)).searchParams.get("offset"));
      if (offset === 1400) return new Response(null, { status: 502 });
      return Response.json({ pagination: { total: 1600 }, items: Array(200).fill(item) });
    },
  } as const;
  const ordinary = await readCircleCatalogue(options);
  assert.equal(ordinary.offers.length, 1000);
  assert.equal(ordinary.complete, false);
  const inventory = await readCircleCatalogue({ ...options, inventory: true });
  assert.equal(inventory.offers.length, 1400);
  assert.equal(inventory.complete, false);
  assert.deepEqual(inventory.pageFailures, [
    { network: ARC_MAINNET_NETWORK, offset: 1400, status: 502, reason: "http" },
  ]);
});

test("Circle partial reads classify invalid responses and deadlines without provider text", async () => {
  const failures = [
    { fetch: () => new Response("malformed-provider-detail"), reason: "invalid_response" },
    { fetch: () => { throw new DOMException("timeout-provider-detail", "TimeoutError"); }, reason: "timeout" },
  ] as const;
  for (const failure of failures) {
    const result = await readCircleCatalogue({
      networks: [ARC_MAINNET_NETWORK],
      inventory: true,
      fetchImpl: async (url) => Number(new URL(String(url)).searchParams.get("offset")) === 0
        ? Response.json({ pagination: { total: 400 }, items: Array(200).fill(item) })
        : failure.fetch(),
    });
    assert.equal(result.offers.length, 200);
    assert.equal(result.complete, false);
    assert.deepEqual(result.pageFailures, [
      { network: ARC_MAINNET_NETWORK, offset: 200, status: null, reason: failure.reason },
    ]);
  }
});

test("Circle inventory honors seconds and HTTP dates when retrying the same page", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const offsets: number[] = [];
  const inventory = readCircleCatalogue({
    networks: [ARC_MAINNET_NETWORK],
    inventory: true,
    fetchImpl: async (url) => {
      offsets.push(Number(new URL(String(url)).searchParams.get("offset")));
      if (offsets.length === 2) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
      if (offsets.length === 3) {
        const reset = new Date(now.getTime() + 65_000).toUTCString();
        return new Response(null, { status: 429, headers: { "Retry-After": reset } });
      }
      return Response.json({ pagination: { total: 400 }, items: Array(200).fill(item) });
    },
  });
  await nextTurn();
  t.mock.timers.tick(59_999);
  await nextTurn();
  assert.deepEqual(offsets, [0, 200]);
  t.mock.timers.tick(1);
  await nextTurn();
  assert.deepEqual(offsets, [0, 200, 200]);
  t.mock.timers.tick(4_999);
  await nextTurn();
  assert.deepEqual(offsets, [0, 200, 200]);
  t.mock.timers.tick(1);

  const result = await inventory;
  assert.deepEqual(offsets, [0, 200, 200, 200]);
  assert.equal(result.offers.length, 400);
  assert.equal(result.complete, true);
  assert.equal(result.retries, 2);
  assert.deepEqual(result.pageFailures, []);
});

test("Circle inventory stops before a Retry-After beyond the remaining wait allowance", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const offsets: number[] = [];
  const inventory = readCircleCatalogue({
    networks: [ARC_MAINNET_NETWORK],
    inventory: true,
    fetchImpl: async (url) => {
      offsets.push(Number(new URL(String(url)).searchParams.get("offset")));
      if (offsets.length === 1) return Response.json({ pagination: { total: 400 }, items: Array(200).fill(item) });
      return new Response(null, { status: 429, headers: { "Retry-After": offsets.length === 2 ? "60" : "6" } });
    },
  });
  await nextTurn();
  t.mock.timers.tick(60_000);
  const result = await inventory;
  assert.deepEqual(offsets, [0, 200, 200]);
  assert.equal(result.offers.length, 200);
  assert.equal(result.complete, false);
  assert.equal(result.retries, 1);
  assert.deepEqual(result.pageFailures, [
    { network: ARC_MAINNET_NETWORK, offset: 200, status: 429, reason: "http" },
  ]);
});

test("Circle retries are capped across the whole scan even when Retry-After is zero", async () => {
  const offsets: number[] = [];
  const result = await readCircleCatalogue({
    networks: [ARC_MAINNET_NETWORK],
    inventory: true,
    fetchImpl: async (url) => {
      const offset = Number(new URL(String(url)).searchParams.get("offset"));
      const firstRequest = !offsets.includes(offset);
      offsets.push(offset);
      if (offset && firstRequest) return new Response(null, { status: 429, headers: { "Retry-After": "0" } });
      return Response.json({ pagination: { total: 800 }, items: Array(200).fill(item) });
    },
  });
  assert.deepEqual(offsets, [0, 200, 200, 400, 400, 600]);
  assert.equal(result.offers.length, 600);
  assert.equal(result.complete, false);
  assert.equal(result.retries, 2);
  assert.equal(result.pageFailures[0].offset, 600);
});

test("A job deadline interrupts the Circle fallback wait and keeps the original 429", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const deadline = new AbortController();
  let calls = 0;
  const inventory = readCircleCatalogue({
    networks: [ARC_MAINNET_NETWORK],
    inventory: true,
    signal: deadline.signal,
    fetchImpl: async () => ++calls === 1
      ? Response.json({ pagination: { total: 400 }, items: Array(200).fill(item) })
      : new Response(null, { status: 429, headers: { "Retry-After": "1.5" } }),
  });
  await nextTurn();
  t.mock.timers.tick(9_999);
  await nextTurn();
  assert.equal(calls, 2);
  deadline.abort();
  const result = await inventory;
  assert.equal(calls, 2);
  assert.equal(result.offers.length, 200);
  assert.equal(result.complete, false);
  assert.equal(result.retries, 0);
  assert.deepEqual(result.pageFailures, [
    { network: ARC_MAINNET_NETWORK, offset: 200, status: 429, reason: "http" },
  ]);
});

test("Circle live-tool lookups surface 429 without retrying", async () => {
  let calls = 0;
  await assert.rejects(readCircleCatalogue({
    networks: [ARC_MAINNET_NETWORK],
    fetchImpl: async () => {
      calls += 1;
      return new Response(null, { status: 429, headers: { "Retry-After": "0" } });
    },
  }), { name: "CatalogueUnavailableError", status: 429 });
  assert.equal(calls, 1);
});

test("Bazaar keeps Arc terms from a multi-chain catalogue and reports a complete page scan", async () => {
  const data = await readBazaar({
    inventory: true,
    networks: [ARC_MAINNET_NETWORK],
    fetchImpl: async () => Response.json({
      pagination: { total: 2 },
      items: [item, { ...item, accepts: [{ ...accept, network: "eip155:8453" }] }],
    }),
  });
  assert.equal(data.complete, true);
  assert.equal(data.scanned, 2);
  assert.equal(data.offers.length, 1);
});

const [listing] = indexArcListings([offer()], now.toISOString());
function challenge(accepts: unknown[]) {
  return new Response("{}", {
    status: 402,
    headers: { "Payment-Required": Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString("base64") },
  });
}

test("checks use one unpaid request with the catalogued method and detect confirmed Arc price and payee drift", async () => {
  let requested = 0;
  const check = await checkArcListing(listing, {
    now,
    fetchImpl: async (url, init) => {
      requested += 1;
      assert.equal(url, resource);
      assert.equal(init.method, "POST");
      assert.equal(init.body, "{}");
      const headers = new Headers(init.headers);
      for (const name of ["authorization", "x-payment", "payment-signature", "cookie"]) {
        assert.equal(headers.has(name), false);
      }
      return challenge([
        { ...accept, network: "eip155:8453", amount: "12000" },
        { ...accept, asset: otherPayee, amount: "1" },
        { ...accept, amount: "18000", payTo: otherPayee },
      ]);
    },
  });
  assert.equal(requested, 1);
  assert.equal(check.arc_challenge, true);
  assert.equal(check.live_amount, "18000");
  assert.equal(check.live_payee, otherPayee);
  assert.deepEqual(check.drift.sort(), ["payto_changed", "price_changed"]);
  assert(check.failed_checks.includes("accepts_matches_catalog"));
  assert.equal(check.checked_at, now.toISOString());
  assert(typeof check.latency_ms === "number" && check.latency_ms >= 0 && Number.isInteger(check.latency_ms));
});

test("same-wallet listed terms are matched across accepts and empty-request price is unknown", async () => {
  for (const amount of ["00012000", "0"]) {
    const check = await checkArcListing(listing, { now, fetchImpl: async () => challenge([
      { ...accept, amount: "1", extra: { name: "GatewayWalletBatched" } },
      { ...accept, amount },
    ]) });
    assert.equal(check.arc_challenge, true);
    assert.equal(check.live_amount, amount === "0" ? null : "12000");
    assert.deepEqual(check.drift, []);
    assert(!check.failed_checks.includes("accepts_matches_catalog"));
  }
});

test("non-Arc and timeout results publish failed check codes without arbitrary provider text", async () => {
  const noArc = await checkArcListing(listing, {
    now, fetchImpl: async () => challenge([
      { ...accept, network: "eip155:8453" },
      { ...accept, extra: { name: "GatewayWalletBatched", verifyingContract: otherPayee } },
    ]),
  });
  assert.equal(noArc.arc_challenge, false);
  assert.equal(noArc.live_payee, null);
  assert(noArc.failed_checks.includes("challenge_parseable"));
  const timeout = await checkArcListing(listing, {
    now, fetchImpl: async () => { throw new Error("provider timeout with sensitive response"); },
  });
  assert.equal(timeout.error_category, "timeout");
  assert(!JSON.stringify(timeout).includes("sensitive"));
});

test("summarizeArcOfferIndex counts listings, unique hosts, 7d checks and valid Arc rate", () => {
  const empty = summarizeArcOfferIndex(
    [{ hostname: "api.example.com" }, { hostname: "api.example.com" }, { hostname: "other.example.com" }],
    [],
    now.toISOString(),
  );
  assert.deepEqual(empty, {
    listings: 3,
    hosts: 2,
    checks7d: 0,
    arcChallengeChecks7d: 0,
    arcChallengeRate7d: null,
    asOf: now.toISOString(),
    checkedEndpoints7d: 0,
    checkedHosts7d: 0,
    truncated: false,
  });

  const populated = summarizeArcOfferIndex(
    [{ hostname: "a.example" }, { hostname: "b.example" }, { hostname: "a.example" }, { hostname: "c.example" }],
    [{ arc_challenge: true }, { arc_challenge: false }, { arc_challenge: true }, { arc_challenge: true }],
    now.toISOString(),
  );
  assert.equal(populated.listings, 4);
  assert.equal(populated.hosts, 3);
  assert.equal(populated.checks7d, 4);
  assert.equal(populated.arcChallengeChecks7d, 3);
  assert.equal(populated.arcChallengeRate7d, 0.75);
  assert.equal(populated.asOf, now.toISOString());

  /* The rate's sample, stated: four checks can cover fewer listings. */
  const k = (c: string) => c.repeat(64);
  const sampled = summarizeArcOfferIndex(
    [
      { hostname: "a.example", resource_key: k("a") },
      { hostname: "a.example", resource_key: k("b") },
      { hostname: "b.example", resource_key: k("c") },
      { hostname: "c.example", resource_key: k("d") },
    ],
    [
      { arc_challenge: true, resource_key: k("a") },
      { arc_challenge: true, resource_key: k("a") },
      { arc_challenge: false, resource_key: k("c") },
      { arc_challenge: true, resource_key: k("e") }, // a listing that left the window
    ],
    now.toISOString(),
  );
  assert.equal(sampled.checks7d, 4);
  assert.equal(sampled.checkedEndpoints7d, 2, "two of four listings were checked");
  assert.equal(sampled.checkedHosts7d, 2);
});

/* ---- the index page and the 7-day summary, read through a stand-in store ---- */

type StoreCall = { table: string; ops: unknown[][] };
type StoreHandler = (call: StoreCall) => { data: unknown; error: unknown };

/** A chainable stand-in for the Supabase client that records every query. */
function fakeStore(handlers: Record<string, StoreHandler>, calls: StoreCall[] = []) {
  return {
    from(table: string) {
      const call: StoreCall = { table, ops: [] };
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "gte", "lte", "order", "ilike", "eq", "in", "range", "limit", "abortSignal", "not"]) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        calls.push(call);
        const handler = handlers[table] ?? (() => ({ data: [], error: null }));
        return Promise.resolve().then(() => handler(call)).then(resolve, reject);
      };
      return builder;
    },
  } as never;
}

const opsNamed = (call: StoreCall | undefined, name: string) => (call?.ops ?? []).filter((op) => op[0] === name);
const pageKey = (n: number) => n.toString(16).padStart(64, "0");
function pageListing(n: number, method: "GET" | "POST" = "POST") {
  return {
    resource_key: pageKey(n), resource: `https://seller${n}.example/api`, hostname: `seller${n}.example`, method,
    sources: ["circle"], listed_amount: "100000", listed_payee: payee, listed_rail: "wallet",
    listed_at: now.toISOString(), last_checked_at: null,
  };
}

test("an index page carries each listing's latest check from one extra query, and filters by method", async () => {
  const listings = Array.from({ length: ARC_INDEX_PAGE_SIZE + 1 }, (_, n) => pageListing(n + 1));
  const calls: StoreCall[] = [];
  setByoaClientForTesting(fakeStore({
    arc_offer_index: () => ({ data: listings, error: null }),
    arc_offer_checks: () => ({
      data: [
        // Newest first, as asked for; the first row per key is its latest check.
        { resource_key: pageKey(1), checked_at: "2026-11-20T03:00:00Z", http_status: 402, error_category: "none", arc_challenge: true,
          live_amount: "150000", live_payee: otherPayee.toUpperCase().replace("0X", "0x"), live_rail: "wallet", drift: ["payto_changed", "price_changed"], failed_checks: ["accepts_matches_catalog"] },
        { resource_key: pageKey(2), checked_at: "2026-11-20T02:00:00Z", http_status: null, error_category: "timeout", arc_challenge: false,
          live_amount: null, live_payee: null, live_rail: null, drift: [], failed_checks: ["endpoint_reachable"] },
        { resource_key: pageKey(1), checked_at: "2026-11-19T00:00:00Z", http_status: 402, error_category: "none", arc_challenge: true,
          live_amount: "100000", live_payee: payee, live_rail: "wallet", drift: [], failed_checks: [] },
        // A key that is not on this page is ignored.
        { resource_key: pageKey(99), checked_at: "2026-11-20T04:00:00Z", http_status: 402, error_category: "none", arc_challenge: true,
          live_amount: "1", live_payee: payee, live_rail: "wallet", drift: [], failed_checks: [] },
      ],
      error: null,
    }),
  }, calls));
  try {
    const page = await listArcOfferIndex(1, "seller", { method: "POST" });
    assert(page);
    assert.equal(page.items.length, ARC_INDEX_PAGE_SIZE);
    assert.equal(page.more, true);
    assert.equal(page.latestChecksRead, true);

    const indexCall = calls.find((call) => call.table === "arc_offer_index");
    assert.deepEqual(opsNamed(indexCall, "eq"), [["eq", "method", "POST"]], "the method filter reaches the query");
    assert.deepEqual(opsNamed(indexCall, "ilike"), [["ilike", "resource", "%seller%"]]);

    const checkCalls = calls.filter((call) => call.table === "arc_offer_checks");
    assert.equal(checkCalls.length, 1, "one extra query for the whole page");
    assert.deepEqual(opsNamed(checkCalls[0], "in"), [["in", "resource_key", listings.slice(0, ARC_INDEX_PAGE_SIZE).map((row) => row.resource_key)]]);
    assert.deepEqual(opsNamed(checkCalls[0], "order"), [["order", "checked_at", { ascending: false }]]);

    assert.deepEqual(page.items[0].latestCheck, {
      checkedAt: "2026-11-20T03:00:00Z", httpStatus: 402, errorCategory: "none", arcChallenge: true,
      drift: ["payto_changed", "price_changed"], failedChecks: ["accepts_matches_catalog"],
      livePayee: otherPayee, liveAmount: "150000", liveRail: "wallet",
    }, "the newest check of the key, with the live payee and price");
    assert.equal(page.items[1].latestCheck?.httpStatus, null);
    assert.equal(page.items[1].latestCheck?.errorCategory, "timeout");
    assert.equal(page.items[2].latestCheck, null, "a listing without a check has none");
    assert.equal(page.items[0].resource_key, pageKey(1), "listing fields are kept");
    assert.equal(page.items[0].listed_payee, payee);
  } finally {
    setByoaClientForTesting(null);
  }
});

test("an index page without a method lists both, and a failed check read is said, not hidden", async () => {
  const calls: StoreCall[] = [];
  setByoaClientForTesting(fakeStore({
    arc_offer_index: () => ({ data: [pageListing(1, "GET"), pageListing(2, "POST")], error: null }),
    arc_offer_checks: () => ({ data: null, error: { code: "57014" } }),
  }, calls));
  try {
    const page = await listArcOfferIndex(1, "");
    assert(page);
    assert.equal(page.more, false);
    assert.deepEqual(opsNamed(calls.find((call) => call.table === "arc_offer_index"), "eq"), [], "no method filter");
    assert.equal(page.latestChecksRead, false);
    assert.deepEqual(page.items.map((item) => item.latestCheck), [null, null]);
    assert.deepEqual(page.items.map((item) => item.method), ["GET", "POST"]);

    calls.length = 0;
    await listArcOfferIndex(1, "", { method: "PUT" as never });
    assert.deepEqual(opsNamed(calls.find((call) => call.table === "arc_offer_index"), "eq"), [], "only GET or POST filters");
  } finally {
    setByoaClientForTesting(null);
  }
});

test("the 7-day summary flags a read that stopped at the row cap instead of cutting it silently", async () => {
  const fullPage = (call: StoreCall) => {
    const [, start, end] = opsNamed(call, "range")[0] as [string, number, number];
    return { data: Array.from({ length: end - start + 1 }, (_, i) => ({ hostname: "h.example", resource_key: pageKey(start + i), arc_challenge: true })), error: null };
  };
  setByoaClientForTesting(fakeStore({
    arc_offer_index: fullPage,
    arc_offer_checks: () => ({ data: [{ arc_challenge: true, resource_key: pageKey(1) }], error: null }),
  }));
  try {
    const capped = await readArcOfferIndexSummary(now);
    assert(capped);
    assert.equal(capped.listings, ARC_INDEX_WINDOW_ROW_CAP);
    assert.equal(capped.truncated, true, "the listings read hit the cap");
  } finally {
    setByoaClientForTesting(null);
  }

  setByoaClientForTesting(fakeStore({
    arc_offer_index: () => ({ data: [{ hostname: "a.example", resource_key: pageKey(1) }], error: null }),
    arc_offer_checks: fullPage,
  }));
  try {
    const cappedChecks = await readArcOfferIndexSummary(now);
    assert.equal(cappedChecks?.truncated, true, "the checks read hit the cap");
  } finally {
    setByoaClientForTesting(null);
  }

  setByoaClientForTesting(fakeStore({
    arc_offer_index: () => ({ data: [{ hostname: "a.example", resource_key: pageKey(1) }], error: null }),
    arc_offer_checks: () => ({ data: [{ arc_challenge: true, resource_key: pageKey(1) }], error: null }),
  }));
  try {
    const whole = await readArcOfferIndexSummary(now);
    assert.equal(whole?.truncated, false);
    assert.equal(whole?.checkedEndpoints7d, 1);
  } finally {
    setByoaClientForTesting(null);
  }
});

test("a check that got no HTTP answer stores no latency", async () => {
  const timeout = await checkArcListing(listing, {
    now, fetchImpl: async () => { throw new Error("connect timeout"); },
  });
  assert.equal(timeout.http_status, null);
  assert.equal(timeout.latency_ms, null, "the time to failure is not a response time");
  const answered = await checkArcListing(listing, { now, fetchImpl: async () => challenge([accept]) });
  assert.equal(answered.http_status, 402);
  assert(typeof answered.latency_ms === "number");
});

test("listArcOfferIndex caches complete pages per filter and never caches failed latest checks", async () => {
  const calls: StoreCall[] = [];
  let failChecks = false;
  setByoaClientForTesting(fakeStore({
    arc_offer_index: (call) => opsNamed(call, "ilike").some(([, , v]) => v === "%uncached%")
      ? { data: [pageListing(2, "GET")], error: null }
      : { data: [pageListing(1, "GET")], error: null },
    arc_offer_checks: () => failChecks
      ? { data: null, error: { code: "57014" } }
      : {
          data: [{
            resource_key: pageKey(1),
            checked_at: "2026-12-01T00:00:00Z",
            http_status: 402,
            error_category: "none",
            arc_challenge: true,
            live_amount: "100000",
            live_payee: payee,
            live_rail: "wallet",
            drift: [],
            failed_checks: [],
          }],
          error: null,
        },
  }, calls));
  try {
    const first = await listArcOfferIndex(1, "", { method: "GET" });
    assert(first && first.latestChecksRead);
    assert.equal(calls.length, 2);

    // Identical query hits page cache without touching DB.
    const second = await listArcOfferIndex(1, "", { method: "GET" });
    assert.deepEqual(second, first);
    assert.equal(calls.length, 2);

    // Distinct filter queries arc_offer_index, while latest check for pageKey(1) hits checks cache.
    const distinct = await listArcOfferIndex(1, "", { method: "POST" });
    assert(distinct && distinct.latestChecksRead);
    assert.equal(calls.length, 3, "only arc_offer_index queried; latestCheck reused from cache");

    // A failed latest checks read is never cached and retries on the next request.
    failChecks = true;
    const degraded = await listArcOfferIndex(2, "uncached", { method: "GET" });
    assert(degraded && !degraded.latestChecksRead);
    const callsAfterFailure = calls.length;
    failChecks = false;
    const retried = await listArcOfferIndex(2, "uncached", { method: "GET" });
    assert(retried && retried.latestChecksRead);
    assert(calls.length > callsAfterFailure, "incomplete page was not cached");
  } finally {
    setByoaClientForTesting(null);
  }
});
