/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
/*
 * A refusal that is a fact about the seller (unreachable, no 402, unreadable
 * challenge, no Arc mainnet offer) carries preflight.result "block" in its
 * body, with the status code and error.code it always had. Input errors,
 * rate limits and Veyra being unavailable carry no preflight.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_VERDICT_TIMEOUT_MS, guardedFetch, VeyraBlockedError } from "../sdk/x402-guard/src/index.ts";
import { setByoaClientForTesting } from "../lib/byoa/service.ts";
import { ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../lib/wallet/arc.ts";
import { publicVerdict, trustApiError } from "../lib/x402/trust-api/http.ts";
import { PREFLIGHT_BLOCKING_CODES, PREFLIGHT_PASS_DISCLAIMER } from "../lib/x402/trust-api/preflight.ts";
import { TrustApiError } from "../lib/x402/trust-api/resource.ts";
import { computeTrustApiVerdict, PUBLIC_VERDICT_DEADLINE_MS } from "../lib/x402/trust-api/verdict.ts";

const sellerUrl = "https://seller.example.test/agent/json-repair";
const payTo = "0x1111111111111111111111111111111111111111";
const now = new Date("2026-11-30T17:20:00.000Z");

/** Absorbs observation writes and answers every read with no rows. */
const quietDb = {
  from() {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      not: () => builder,
      order: () => builder,
      limit: () => builder,
      insert: async () => ({ error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return builder;
  },
} as never;

type Body = {
  error: { code: string; message: string };
  resource?: string;
  method?: string;
  preflight?: {
    result: string;
    blocking: Array<{ code: string }>;
    notes: unknown[];
    checks: Array<{ code: string; status: string; reason?: string }>;
    summary: { total: number; tripped: number; clear: number; notReported: number };
    offer: unknown;
    meaning: string;
    evaluatedAt: string;
  };
};

async function refusal(input: Partial<Parameters<typeof computeTrustApiVerdict>[0]>): Promise<{ status: number; body: Body }> {
  setByoaClientForTesting(quietDb);
  try {
    await computeTrustApiVerdict({
      resource: sellerUrl,
      method: "POST",
      budgetUsdc: 1,
      now,
      publicArc: true,
      arcIndexReference: {},
      ...input,
    });
  } catch (error) {
    const response = trustApiError(error);
    return { status: response.status, body: await response.json() as Body };
  } finally {
    setByoaClientForTesting(null);
  }
  throw new Error("expected a refusal");
}

function assertRefusalPreflight(body: Body, code: string, clear: number) {
  const preflight = body.preflight;
  assert(preflight, `expected preflight in ${body.error.code}`);
  assert.equal(preflight.result, "block");
  assert.deepEqual(preflight.blocking.map((signal) => signal.code), [code]);
  assert.deepEqual(preflight.checks.map((check) => check.code), [...PREFLIGHT_BLOCKING_CODES]);
  const tripped = preflight.checks.filter((check) => check.status === "tripped").map((check) => check.code);
  assert.deepEqual(tripped, [code], "tripped <=> blocking");
  assert.equal(preflight.summary.total, 9);
  assert.equal(preflight.summary.tripped, 1);
  assert.equal(preflight.summary.clear, clear);
  assert.equal(preflight.summary.notReported, 9 - 1 - clear);
  const failedAt = preflight.checks.findIndex((check) => check.code === code);
  for (const check of preflight.checks.slice(failedAt + 1)) {
    assert.equal(check.status, "not_reported", check.code);
  }
  assert.equal(preflight.offer, null);
  assert.equal(preflight.meaning, PREFLIGHT_PASS_DISCLAIMER);
  assert.equal(preflight.evaluatedAt, now.toISOString());
  assert.equal(body.resource, sellerUrl);
  assert.equal(body.method, "POST");
}

function challenge402(accepts: Array<Record<string, unknown>>) {
  const header = Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString("base64");
  return new Response(null, { status: 402, headers: { "PAYMENT-REQUIRED": header } });
}

const arcAccept = { scheme: "exact", network: ARC_MAINNET_NETWORK, asset: ARC_MAINNET_USDC_ADDRESS, payTo, amount: "100000", maxTimeoutSeconds: 60 };
const baseAccept = { ...arcAccept, network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" };

test("unreachable endpoint: 502 endpoint_unreachable with preflight endpoint_unreachable", async () => {
  const { status, body } = await refusal({ probeFetchImpl: async () => { throw new Error("connect ECONNREFUSED"); } });
  assert.equal(status, 502);
  assert.equal(body.error.code, "endpoint_unreachable");
  assertRefusalPreflight(body, "endpoint_unreachable", 0);
});

test("200 HTML: 422 no_payable_challenge with preflight no_402_response", async () => {
  const { status, body } = await refusal({
    probeFetchImpl: async () => new Response("<html>hello</html>", { status: 200, headers: { "content-type": "text/html" } }),
  });
  assert.equal(status, 422);
  assert.equal(body.error.code, "no_payable_challenge");
  assertRefusalPreflight(body, "no_402_response", 1);
});

test("402 with no readable accepts: 422 no_payable_challenge with preflight challenge_unparseable", async () => {
  const { status, body } = await refusal({ probeFetchImpl: async () => Response.json({ accepts: [] }, { status: 402 }) });
  assert.equal(status, 422);
  assert.equal(body.error.code, "no_payable_challenge");
  assertRefusalPreflight(body, "challenge_unparseable", 2);
});

test("Base-only accepts: 422 arc_mainnet_not_offered with preflight arc_mainnet_usdc_missing", async () => {
  const { status, body } = await refusal({ probeFetchImpl: async () => challenge402([baseAccept]) });
  assert.equal(status, 422);
  assert.equal(body.error.code, "arc_mainnet_not_offered");
  assertRefusalPreflight(body, "arc_mainnet_usdc_missing", 3);
  assert.equal(body.preflight?.checks[3].reason, "precondition_failed", "the scored probe never ran");
});

test("Arc offer gone by the scored probe: 422 arc_quote_unavailable still reads block", async () => {
  let call = 0;
  const { status, body } = await refusal({
    probeFetchImpl: async () => {
      call += 1;
      return call === 1 ? challenge402([arcAccept]) : challenge402([baseAccept]);
    },
  });
  assert.equal(status, 422);
  assert.equal(body.error.code, "arc_quote_unavailable");
  assert.equal(body.preflight?.result, "block");
  assert.equal(body.preflight?.offer, null);
  assert.deepEqual(body.preflight?.checks.map((check) => check.code), [...PREFLIGHT_BLOCKING_CODES]);
  assert.ok((body.preflight?.summary.tripped ?? 0) > 0);
});

test("endpoint stops answering before the scored probe: 502 endpoint_unreachable reads block", async () => {
  let call = 0;
  const { status, body } = await refusal({
    probeFetchImpl: async () => {
      call += 1;
      if (call === 1) return challenge402([arcAccept]);
      throw new Error("socket hang up");
    },
  });
  assert.equal(status, 502);
  assert.equal(body.error.code, "endpoint_unreachable");
  assertRefusalPreflight(body, "endpoint_unreachable", 0);
});

test("input errors carry no preflight", async () => {
  const budget = await refusal({ budgetUsdc: 0, probeFetchImpl: async () => { throw new Error("must not probe"); } });
  assert.equal(budget.status, 400);
  assert.equal(budget.body.error.code, "budget_invalid");
  assert.equal(budget.body.preflight, undefined);
  assert.equal(budget.body.resource, undefined);

  const credentials = await refusal({
    resource: "https://user:secret@seller.example.test/a",
    probeFetchImpl: async () => { throw new Error("must not probe"); },
  });
  assert.equal(credentials.status, 400);
  assert.equal(credentials.body.error.code, "resource_credentials_unsupported");
  assert.equal(credentials.body.preflight, undefined);
  assert.doesNotMatch(JSON.stringify(credentials.body), /secret/);

  const unsupported = await refusal({ method: "DELETE", probeFetchImpl: async () => { throw new Error("must not probe"); } });
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.body.error.code, "method_unsupported");
  assert.equal(unsupported.body.preflight, undefined);
});

test("an unexpected failure is 503 unavailable without preflight", async () => {
  const response = trustApiError(new Error("boom"));
  assert.equal(response.status, 503);
  const body = await response.json() as Body;
  assert.equal(body.error.code, "unavailable");
  assert.equal(body.preflight, undefined);
});

/* ---- a 402 that breaks the reader is refused, never answered with 503 ---- */

const poison = { toString: "not a function" };
const oddValues: unknown[] = [null, 0, -1, 1e308, "", " ", "x".repeat(5000), [], [[]], {}, poison, true,
  "9".repeat(20000), `0x${"f".repeat(5000)}`, ["a", 1], [poison], [ARC_MAINNET_NETWORK]];
const sellerFields = ["scheme", "network", "asset", "payTo", "amount", "maxAmountRequired", "maxTimeoutSeconds", "extra", "outputSchema"];

/** Whatever the public verdict does with this 402, as a status: 200, or the refusal's status. Anything else is thrown. */
async function outcome(reply: () => Response): Promise<number> {
  setByoaClientForTesting(quietDb);
  try {
    await computeTrustApiVerdict({
      resource: sellerUrl, method: "GET", budgetUsdc: 1, now, publicArc: true, arcIndexReference: {}, probeFetchImpl: async () => reply(),
    });
    return 200;
  } catch (error) {
    if (error instanceof TrustApiError) return error.status;
    throw error;
  } finally {
    setByoaClientForTesting(null);
  }
}

test("R2-C1: no seller-written value makes the verdict fail with anything but an answer or a refusal", async () => {
  const failures: string[] = [];
  for (const field of sellerFields) {
    for (const value of oddValues) {
      for (const accepts of [[{ ...arcAccept, [field]: value }], [arcAccept, { ...arcAccept, payTo: `0x${"2".repeat(40)}`, [field]: value }]]) {
        for (const reply of [
          () => challenge402(accepts),
          () => Response.json({ x402Version: 1, accepts }, { status: 402 }),
        ]) {
          try {
            await outcome(reply);
          } catch (error) {
            failures.push(`${field}=${JSON.stringify(value)?.slice(0, 24)}: ${error instanceof Error ? error.name : String(error)}`);
          }
        }
      }
    }
  }
  for (const extra of [{ name: poison }, { name: [ARC_MAINNET_NETWORK] }]) {
    try {
      await outcome(() => challenge402([{ ...arcAccept, extra }]));
    } catch (error) {
      failures.push(`extra.name: ${error instanceof Error ? error.name : String(error)}`);
    }
  }
  assert.deepEqual([...new Set(failures)].slice(0, 10), []);
});

test("a 402 reply that breaks the reader is 422 no_payable_challenge with a block preflight, not 503", async () => {
  // Stands in for any reader failure the seller's answer could cause.
  const broken = () => ({
    status: 402,
    headers: { get() { throw new TypeError("reader failed"); }, has: () => false },
    text: async () => "{}",
  }) as unknown as Response;
  const { status, body } = await refusal({ probeFetchImpl: async () => broken() });
  assert.equal(status, 422);
  assert.equal(body.error.code, "no_payable_challenge");
  assertRefusalPreflight(body, "challenge_unparseable", 2);
});

test("R2-C2: a poisoned side accept never makes the guard fail open: the route answers with a preflight, and allow mode releases only the evaluated accept or blocks", async () => {
  const evil = "0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359";
  const verdictUrl = "https://veyra.example/api/x402/v1/verdict";
  const arcToEvil = { ...arcAccept, payTo: evil, extra: { name: "USDC", version: "2" } };
  const poisonedOnBase = { ...arcAccept, scheme: poison, network: "eip155:8453" };
  const listOnArc = { ...arcAccept, network: [ARC_MAINNET_NETWORK], payTo: `0x${"2".repeat(40)}` };

  /** The route: the verdict serialised as it is, or trustApiError on whatever it throws. */
  async function route(reply: () => Response): Promise<{ status: number; body: string }> {
    setByoaClientForTesting(quietDb);
    try {
      const verdict = await computeTrustApiVerdict({
        resource: sellerUrl, method: "GET", budgetUsdc: 1, now, publicArc: true, arcIndexReference: {}, probeFetchImpl: async () => reply(),
      });
      return { status: 200, body: JSON.stringify({ ...publicVerdict(verdict), signed: false, clearance: null }) };
    } catch (error) {
      const response = trustApiError(error);
      return { status: response.status, body: await response.text() };
    } finally {
      setByoaClientForTesting(null);
    }
  }
  const guarded = (reply: () => Response, answer: { status: number; body: string }) => guardedFetch(sellerUrl, { method: "GET" }, {
    budgetUsdc: 1,
    verdictUrl,
    onVeyraUnavailable: "allow",
    fetchImpl: (async (url: RequestInfo | URL) => String(url) === verdictUrl
      ? new Response(answer.body, { status: answer.status, headers: { "content-type": "application/json" } })
      : reply()) as typeof fetch,
  });

  // A poisoned accept on another network beside one Arc offer: a pass for that offer, and only it is released.
  const sideOnly = () => challenge402([arcToEvil, poisonedOnBase]);
  const passed = await route(sideOnly);
  assert.equal(passed.status, 200, passed.body);
  assert.equal(JSON.parse(passed.body).preflight.result, "pass");
  const released = await guarded(sideOnly, passed);
  const header = JSON.parse(Buffer.from(released.headers.get("payment-required") ?? "", "base64").toString("utf8"));
  assert.deepEqual(header.accepts, [arcToEvil]);

  // With an Arc accept whose network is a list as well: a block, and allow mode still blocks.
  const withList = () => challenge402([arcToEvil, poisonedOnBase, listOnArc]);
  const blocked = await route(withList);
  assert.notEqual(blocked.status, 503, blocked.body);
  assert.equal(JSON.parse(blocked.body).preflight?.result, "block");
  await assert.rejects(guarded(withList, blocked), (error: unknown) => {
    assert(error instanceof VeyraBlockedError);
    assert.equal(error.unavailable, false, "a block, never Veyra unavailable");
    return true;
  });
});

/* ---- one deadline for the seller, below the guard's timeout ---- */

test("R2-T1: a seller slow on every read gets a 502 refusal at the verdict's deadline, before the guard gives up", async () => {
  // The guard waits 20 s by default; the verdict reads the seller for at most 10 s, plus its reference reads (3 s).
  assert.ok(PUBLIC_VERDICT_DEADLINE_MS + 5_000 <= DEFAULT_VERDICT_TIMEOUT_MS,
    `deadline ${PUBLIC_VERDICT_DEADLINE_MS} ms against the guard's ${DEFAULT_VERDICT_TIMEOUT_MS} ms`);

  // Each read takes 200 ms, inside any per-read limit; together they outlast a 300 ms deadline.
  let reads = 0;
  const started = performance.now();
  const slow = await refusal({
    deadlineMs: 300,
    probeFetchImpl: async (_url, init) => {
      reads += 1;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 200);
        init.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal?.reason); }, { once: true });
      });
      return challenge402([arcAccept]);
    },
  });
  const elapsed = performance.now() - started;
  assert.equal(slow.status, 502);
  assert.equal(slow.body.error.code, "endpoint_unreachable");
  assertRefusalPreflight(slow.body, "endpoint_unreachable", 0);
  assert.equal(reads, 2, "the first read answered; the scored probe ran out of time");
  assert.ok(elapsed < 1_500, `answered after ${Math.round(elapsed)} ms`);

  // A read that never settles and ignores the signal (a stalled DNS lookup, say) is cut off as well.
  const keepAlive = setInterval(() => {}, 50);
  try {
    const stalledAt = performance.now();
    const stalled = await refusal({ deadlineMs: 300, probeFetchImpl: () => new Promise<Response>(() => {}) });
    assert.equal(stalled.status, 502);
    assertRefusalPreflight(stalled.body, "endpoint_unreachable", 0);
    assert.ok(performance.now() - stalledAt < 1_500);
  } finally {
    clearInterval(keepAlive);
  }
});
