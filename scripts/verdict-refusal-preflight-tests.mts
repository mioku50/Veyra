/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
/*
 * A refusal that is a fact about the seller (unreachable, no 402, unreadable
 * challenge, no Arc mainnet offer) carries preflight.result "block" in its
 * body, with the status code and error.code it always had. Input errors,
 * rate limits and Veyra being unavailable carry no preflight.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setByoaClientForTesting } from "../lib/byoa/service.ts";
import { ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../lib/wallet/arc.ts";
import { trustApiError } from "../lib/x402/trust-api/http.ts";
import { PREFLIGHT_BLOCKING_CODES, PREFLIGHT_PASS_DISCLAIMER } from "../lib/x402/trust-api/preflight.ts";
import { computeTrustApiVerdict } from "../lib/x402/trust-api/verdict.ts";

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
