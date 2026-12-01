/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentSignatureHeader } from "@x402/core/http";
import { authorizationTypes, toClientEvmSigner } from "@x402/evm";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { ExactEvmSchemeV1 } from "@x402/evm/v1";
import { getAddress, recoverTypedDataAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  ARC_MAINNET_NETWORK,
  ARC_MAINNET_USDC,
  createGuardedFetch,
  DEFAULT_VERDICT_TIMEOUT_MS,
  guardedFetch,
  VeyraBlockedError,
  type VeyraVerdictResponse,
} from "../sdk/x402-guard/src/index.ts";

const resource = "https://seller.example/v1/search";
const verdictUrl = "https://veyra.example/api/x402/v1/verdict";
const payee = "0x1F3a000000000000000000000000000000009C20"; // checksummed, as sellers publish
const otherPayee = "0x9999000000000000000000000000000000000001";

type Accept = Record<string, unknown>;

function arcAccept(overrides: Accept = {}): Accept {
  return {
    scheme: "exact",
    network: ARC_MAINNET_NETWORK,
    asset: ARC_MAINNET_USDC,
    payTo: payee,
    amount: "100000",
    maxTimeoutSeconds: 60,
    extra: { name: "USDC", version: "2" },
    ...overrides,
  };
}

/** Eleven non-Arc accepts, the shape of a real multi-network seller. */
function otherNetworkAccepts(): Accept[] {
  const networks = [
    "eip155:8453", "eip155:84532", "eip155:1", "eip155:137", "eip155:42161", "eip155:10",
    "eip155:43114", "eip155:5042002", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "eip155:56", "eip155:324",
  ];
  return networks.map((network, index) => ({
    scheme: "exact",
    network,
    asset: `0x${String(index + 1).padStart(40, "a")}`,
    payTo: `0x${String(index + 1).padStart(40, "b")}`,
    amount: "100000",
    maxTimeoutSeconds: 60,
  }));
}

function v2Challenge(accepts: Accept[]): Record<string, unknown> {
  return {
    x402Version: 2,
    error: "Payment required",
    resource: { url: resource, description: "Search", mimeType: "application/json" },
    accepts,
    extensions: { bazaar: { info: { input: { type: "http" } } } },
  };
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

function decode(value: string | null): Record<string, unknown> {
  assert.ok(value, "PAYMENT-REQUIRED header present");
  return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
}

function v2Response(accepts: Accept[]): Response {
  return new Response("{}", {
    status: 402,
    headers: {
      "PAYMENT-REQUIRED": encode(v2Challenge(accepts)),
      "content-type": "application/json",
      "x-seller-trace": "trace-1",
    },
  });
}

function passVerdict(offer: Record<string, unknown> | null | undefined = {}): VeyraVerdictResponse {
  const preflight: Record<string, unknown> = {
    result: "pass",
    blocking: [],
    notes: [{ code: "no_saved_check", detail: "No saved Veyra check of this endpoint has a live payee to compare with." }],
    checks: [
      { code: "endpoint_unreachable", status: "clear" },
      { code: "payto_differs_from_last_check", status: "not_reported", reason: "no_saved_check" },
    ],
    summary: { total: 9, tripped: 0, clear: 8, notReported: 1 },
    meaning: "pass means no concrete reason not to pay was found.",
    evaluatedAt: "2026-11-30T17:13:30.000Z",
  };
  if (offer !== undefined) {
    preflight.offer = offer === null ? null : {
      scheme: "exact",
      network: ARC_MAINNET_NETWORK,
      asset: ARC_MAINNET_USDC,
      payTo: payee.toLowerCase(),
      amountAtomic: "100000",
      maxTimeoutSeconds: 60,
      ...offer,
    };
  }
  return {
    payTo: payee.toLowerCase(),
    network: ARC_MAINNET_NETWORK,
    priceUsdc: 0.1,
    preflight: preflight as VeyraVerdictResponse["preflight"],
  };
}

function stub(upstream: () => Response, verdict: (init?: RequestInit) => Response | Promise<Response>) {
  const calls = { verdict: 0, upstream: 0 };
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === verdictUrl) {
      calls.verdict += 1;
      return verdict(init);
    }
    calls.upstream += 1;
    return upstream();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

async function rejectsBlocked(promise: Promise<unknown>, check: (error: VeyraBlockedError) => void) {
  await assert.rejects(promise, (error: unknown) => {
    assert(error instanceof VeyraBlockedError, `expected VeyraBlockedError, got ${String(error)}`);
    check(error);
    return true;
  });
}

test("guardedFetch passes non-402 responses through without calling Veyra", async () => {
  const { calls, fetchImpl } = stub(() => Response.json({ ok: true }), () => Response.json(passVerdict()));
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(calls.verdict, 0);
});

test("on pass, a 12-network 402 with Arc last comes back holding only the Arc accept", async () => {
  let verdictHeaders: Headers | undefined;
  let verdictBody: Record<string, unknown> | undefined;
  let seen: VeyraVerdictResponse | undefined;
  const accepts = [...otherNetworkAccepts(), arcAccept()];
  assert.equal(accepts.length, 12);
  const guard = createGuardedFetch({
    budgetUsdc: 0.25,
    verdictUrl,
    verdictHeaders: { "Sec-GPC": "1" },
    onVerdict: (verdict) => { seen = verdict; },
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === verdictUrl) {
        verdictHeaders = new Headers(init?.headers);
        verdictBody = JSON.parse(String(init?.body));
        return Response.json(passVerdict());
      }
      return v2Response(accepts);
    }) as typeof fetch,
  });

  const res = await guard(resource, {
    method: "POST",
    headers: { Authorization: "Bearer secret", "PAYMENT-SIGNATURE": "sig" },
  });
  assert.equal(res.status, 402);
  const challenge = decode(res.headers.get("payment-required"));
  assert.deepEqual(challenge.accepts, [arcAccept()]);
  // Every non-accepts field of the challenge survives the rebuild.
  const original = v2Challenge(accepts);
  for (const key of ["x402Version", "error", "resource", "extensions"]) {
    assert.deepEqual(challenge[key], original[key], key);
  }
  assert.equal(res.headers.get("x-seller-trace"), "trace-1");
  assert.equal(await res.text(), "{}");
  assert.deepEqual(verdictBody, { resource, method: "POST", budgetUsdc: 0.25 });
  assert.equal(verdictHeaders?.get("authorization"), null);
  assert.equal(verdictHeaders?.get("payment-signature"), null);
  assert.equal(verdictHeaders?.get("sec-gpc"), "1");
  assert.equal(seen?.preflight?.checks?.length, 2);
  assert.equal(seen?.preflight?.summary?.total, 9);
});

test("a 402 whose Arc payee differs from the verdict is blocked", async () => {
  const { fetchImpl } = stub(
    () => v2Response([...otherNetworkAccepts(), arcAccept({ payTo: otherPayee })]),
    () => Response.json(passVerdict()),
  );
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.unavailable, false);
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
    assert.equal(error.checks.length, 2);
  });
});

test("a 402 whose Arc amount differs from the verdict is blocked", async () => {
  const { fetchImpl } = stub(() => v2Response([arcAccept({ amount: "100001" })]), () => Response.json(passVerdict()));
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
  });
});

test("a second Arc payee next to the verified one is blocked, not silently dropped", async () => {
  const { fetchImpl } = stub(
    () => v2Response([arcAccept(), arcAccept({ payTo: otherPayee, amount: "200000" })]),
    () => Response.json(passVerdict()),
  );
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
    assert.equal(error.blocking[0]?.meta?.offers, 2);
    assert.match(String(error.blocking[0]?.meta?.payees), new RegExp(otherPayee.toLowerCase()));
  });
});

test("a duplicate identical Arc accept is released once", async () => {
  const { fetchImpl } = stub(() => v2Response([arcAccept(), arcAccept()]), () => Response.json(passVerdict()));
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept()]);
});

test("a v1 402 body is filtered to the Arc accept", async () => {
  const v1Arc = { scheme: "exact", network: ARC_MAINNET_NETWORK, asset: ARC_MAINNET_USDC, payTo: payee,
    maxAmountRequired: "100000", resource, maxTimeoutSeconds: 60 };
  const v1Base = { ...v1Arc, network: "base", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" };
  const { fetchImpl } = stub(
    () => Response.json({ x402Version: 1, error: "X-PAYMENT header is required", accepts: [v1Base, v1Arc] }, { status: 402 }),
    () => Response.json(passVerdict()),
  );
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  assert.equal(res.status, 402);
  assert.equal(res.headers.get("payment-required"), null);
  const body = await res.json() as Record<string, unknown>;
  assert.deepEqual(body.accepts, [v1Arc]);
  assert.equal(body.x402Version, 1);
  assert.equal(body.error, "X-PAYMENT header is required");
});

test("an older server without preflight.offer falls back to payTo and priceUsdc", async () => {
  const { fetchImpl } = stub(() => v2Response([...otherNetworkAccepts(), arcAccept()]), () => Response.json(passVerdict(undefined)));
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept()]);

  const mismatch = stub(() => v2Response([arcAccept({ amount: "90000" })]), () => Response.json(passVerdict(undefined)));
  await rejectsBlocked(
    guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl: mismatch.fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "challenge_mismatch"),
  );
});

test("a zero quote releases an amount only up to the budget", async () => {
  const zero = { amountAtomic: "0" };
  for (const amount of ["50000", "100000"]) {
    const within = stub(() => v2Response([arcAccept({ amount })]), () => Response.json(passVerdict(zero)));
    const res = await guardedFetch(resource, { method: "POST" }, { budgetUsdc: 0.1, verdictUrl, fetchImpl: within.fetchImpl });
    assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept({ amount })]);
  }

  const over = stub(() => v2Response([arcAccept({ amount: "100001" })]), () => Response.json(passVerdict(zero)));
  await rejectsBlocked(
    guardedFetch(resource, { method: "POST" }, { budgetUsdc: 0.1, verdictUrl, fetchImpl: over.fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "challenge_mismatch"),
  );
});

test("a 402 with no readable accepts is blocked as challenge_unreadable", async () => {
  const { fetchImpl } = stub(() => new Response("payment required", { status: 402 }), () => Response.json(passVerdict()));
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.blocking[0]?.code, "challenge_unreadable");
    assert.equal(error.unavailable, false);
  });
});

test("guardedFetch throws VeyraBlockedError when preflight returns block, carrying checks", async () => {
  const { fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json({
    preflight: {
      result: "block",
      blocking: [{ code: "payto_differs_from_catalog", detail: "Payee mismatch" }],
      notes: [{ code: "no_reputation_data", detail: "No history" }],
      checks: [{ code: "payto_differs_from_catalog", status: "tripped", detail: "Payee mismatch" }],
      summary: { total: 9, tripped: 1, clear: 8, notReported: 0 },
    },
  }));
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.unavailable, false);
    assert.equal(error.blocking[0]?.code, "payto_differs_from_catalog");
    assert.equal(error.notes[0]?.code, "no_reputation_data");
    assert.equal(error.checks[0]?.status, "tripped");
  });
});

test("4xx refusals are blocks even with onVeyraUnavailable allow", async () => {
  const refusalWithPreflight = {
    error: { code: "arc_mainnet_not_offered", message: "The endpoint offered no usable Arc mainnet USDC option in its live x402 challenge." },
    resource,
    method: "GET",
    preflight: {
      result: "block",
      blocking: [{ code: "arc_mainnet_usdc_missing", detail: "No valid Arc mainnet (eip155:5042) USDC payment option is present.", meta: { network: null } }],
      notes: [],
      checks: [
        { code: "endpoint_unreachable", status: "clear" },
        { code: "arc_mainnet_usdc_missing", status: "tripped" },
        { code: "over_budget", status: "not_reported", reason: "precondition_failed" },
      ],
      summary: { total: 9, tripped: 1, clear: 3, notReported: 5 },
      offer: null,
    },
  };
  const cases: Array<{ status: number; body: unknown; code: string; refusal: string }> = [
    { status: 422, body: refusalWithPreflight, code: "arc_mainnet_usdc_missing", refusal: "arc_mainnet_not_offered" },
    { status: 422, body: { error: { code: "no_payable_challenge", message: "No payable challenge." } }, code: "no_payable_challenge", refusal: "no_payable_challenge" },
    { status: 400, body: { error: { code: "budget_invalid", message: "budgetUsdc must be between 0 and 1." } }, code: "budget_invalid", refusal: "budget_invalid" },
    { status: 403, body: { error: { code: "forbidden", message: "Forbidden." } }, code: "forbidden", refusal: "forbidden" },
  ];
  for (const item of cases) {
    const { fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(item.body, { status: item.status }));
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: "allow", fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, false, item.refusal);
        assert.equal(error.status, item.status);
        assert.equal(error.refusalCode, item.refusal);
        assert.equal(error.blocking[0]?.code, item.code);
      },
    );
  }
});

test("Veyra unavailable: fails closed by default with a reason, and allow returns the raw 402", async () => {
  const cases: Array<{ reply: () => Response | Promise<Response>; reason: string }> = [
    { reply: () => new Response("down", { status: 503 }), reason: "server_error" },
    { reply: () => new Response("busy", { status: 429 }), reason: "rate_limited" },
    { reply: () => Promise.reject(new TypeError("fetch failed")), reason: "network_error" },
    { reply: () => new Response("<html>oops</html>", { status: 200 }), reason: "unparseable_body" },
    { reply: () => new Response("{}", { status: 200 }), reason: "unparseable_body" },
    { reply: () => new Response("not json", { status: 422 }), reason: "unparseable_body" },
    {
      reply: () => new Response("<!doctype html><title>Vercel Security Checkpoint</title>", {
        status: 403,
        headers: { "content-type": "text/html; charset=utf-8", "x-vercel-mitigated": "challenge" },
      }),
      reason: "security_challenge",
    },
  ];
  for (const item of cases) {
    const blockMode = stub(() => v2Response([arcAccept()]), item.reply);
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl: blockMode.fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, true, item.reason);
        assert.equal(error.unavailableReason, item.reason);
        assert.equal(error.blocking[0]?.code, "veyra_unavailable");
        assert.equal(error.blocking[0]?.meta?.reason, item.reason);
      },
    );

    const raw = new Response("402-body", { status: 402, headers: { "PAYMENT-REQUIRED": "raw" } });
    const allowMode = stub(() => raw, item.reply);
    const allowed = await guardedFetch(resource, { method: "GET" }, {
      budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: "allow", fetchImpl: allowMode.fetchImpl,
    });
    assert.equal(allowed, raw, `allow returns the untouched 402 (${item.reason})`);
    assert.equal(await allowed.text(), "402-body");
  }
});

test("a verdict timeout is reported as timeout", async () => {
  const { fetchImpl } = stub(() => v2Response([arcAccept()]), (init) => new Promise<Response>((_, reject) => {
    // AbortSignal.timeout does not hold the event loop open; a real socket would.
    const keepAlive = setTimeout(() => {}, 5_000);
    init?.signal?.addEventListener("abort", () => {
      clearTimeout(keepAlive);
      reject(init.signal?.reason);
    }, { once: true });
  }));
  await rejectsBlocked(
    guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, verdictTimeoutMs: 20, fetchImpl }),
    (error) => {
      assert.equal(error.unavailable, true);
      assert.equal(error.unavailableReason, "timeout");
    },
  );
});

test("methods other than GET and POST are blocked before Veyra is asked", async () => {
  for (const method of ["PUT", "PATCH", "DELETE", "HEAD"]) {
    const { calls, fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(passVerdict()));
    await rejectsBlocked(guardedFetch(resource, { method }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }), (error) => {
      assert.equal(error.blocking[0]?.code, "method_unsupported");
      assert.equal(error.method, method);
    });
    assert.equal(calls.verdict, 0, method);
    assert.equal(calls.upstream, 1, `${method} reaches the seller unchanged`);
  }

  // The method of a Request object is forwarded, not replaced with GET.
  let sentMethod: unknown;
  const fromRequest = stub(() => v2Response([arcAccept()]), (init) => {
    sentMethod = JSON.parse(String(init?.body)).method;
    return Response.json(passVerdict());
  });
  await guardedFetch(new Request(resource, { method: "POST", body: "{}" }), undefined, {
    budgetUsdc: 0.25, verdictUrl, fetchImpl: fromRequest.fetchImpl,
  });
  assert.equal(sentMethod, "POST");

  // A deprecated method override that disagrees with the request blocks.
  const override = stub(() => v2Response([arcAccept()]), () => Response.json(passVerdict()));
  await rejectsBlocked(
    guardedFetch(resource, { method: "POST" }, { budgetUsdc: 0.25, verdictUrl, method: "GET", fetchImpl: override.fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "method_unsupported"),
  );
  assert.equal(override.calls.verdict, 0);
});

test("a URL with credentials is blocked before Veyra is asked", async () => {
  const { calls, fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(passVerdict()));
  await rejectsBlocked(
    guardedFetch("https://user:pass@seller.example/v1/search", { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "resource_credentials_unsupported"),
  );
  assert.equal(calls.verdict, 0);
});

test("A3-U2: Veyra is asked about the URL fetch requested, not the text as written", async () => {
  const asked: unknown[] = [];
  const { fetchImpl } = stub(() => v2Response([arcAccept()]), (init) => {
    asked.push(JSON.parse(String(init?.body)).resource);
    return Response.json(passVerdict());
  });
  // A trailing U+00A0 is percent-encoded into the path that fetch requests; trim() would drop it.
  for (const input of [`${resource}\u00a0`, new URL(`${resource}\u00a0`), new Request(`${resource}\u00a0`)]) {
    await guardedFetch(input, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  }
  assert.deepEqual(asked, Array(3).fill(`${resource}%C2%A0`));
  // A URL the parser cannot read is sent as written, and Veyra refuses it.
  asked.length = 0;
  await guardedFetch("not a url", { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  assert.deepEqual(asked, ["not a url"]);
});

test("the caller's abort propagates and is never turned into allow", async () => {
  const controller = new AbortController();
  let verdictSignal: AbortSignal | undefined;
  const { fetchImpl } = stub(() => v2Response([arcAccept()]), (init) => new Promise<Response>((_, reject) => {
    verdictSignal = init?.signal ?? undefined;
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    setTimeout(() => controller.abort(new Error("caller cancelled")), 5);
  }));
  await assert.rejects(
    guardedFetch(resource, { method: "GET", signal: controller.signal }, {
      budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: "allow", fetchImpl,
    }),
    (error: unknown) => {
      assert(!(error instanceof VeyraBlockedError));
      assert.equal((error as Error).message, "caller cancelled");
      return true;
    },
  );
  assert.equal(verdictSignal?.aborted, true);
});

/* ---- every amount an accept states ---- */

test("G-1: a v1 body accept whose maxAmountRequired differs from the evaluated amount is not released", async () => {
  const split = { ...arcAccept(), maxAmountRequired: "4000000" };
  const { fetchImpl } = stub(
    () => Response.json({ x402Version: 1, error: "X-PAYMENT header is required", accepts: [split] }, { status: 402 }),
    () => Response.json(passVerdict()),
  );
  // A v1 client signs maxAmountRequired: 4 USDC on a 1 USDC budget.
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.unavailable, false);
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
    assert.match(error.blocking[0]?.detail ?? "", /maxAmountRequired/);
  });
});

test("G-6: x402Version 1 inside the PAYMENT-REQUIRED header with an amount/maxAmountRequired split is not released", async () => {
  const header = encode({ x402Version: 1, accepts: [{ ...arcAccept(), maxAmountRequired: "4000000" }] });
  const { fetchImpl } = stub(
    () => new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": header } }),
    () => Response.json(passVerdict()),
  );
  await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl }), (error) => {
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
  });
});

test("an accept that states the same figure twice is released, and a zero quote checks both figures against the budget", async () => {
  const agreeing = { ...arcAccept(), maxAmountRequired: "0100000" };
  const same = stub(() => v2Response([agreeing]), () => Response.json(passVerdict()));
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl: same.fetchImpl });
  assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [agreeing]);

  const zero = { amountAtomic: "0" };
  const within = stub(() => v2Response([{ ...arcAccept({ amount: "50000" }), maxAmountRequired: "90000" }]), () => Response.json(passVerdict(zero)));
  await guardedFetch(resource, { method: "POST" }, { budgetUsdc: 0.1, verdictUrl, fetchImpl: within.fetchImpl });
  const over = stub(() => v2Response([{ ...arcAccept({ amount: "50000" }), maxAmountRequired: "4000000" }]), () => Response.json(passVerdict(zero)));
  await rejectsBlocked(
    guardedFetch(resource, { method: "POST" }, { budgetUsdc: 0.1, verdictUrl, fetchImpl: over.fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "challenge_mismatch"),
  );
  const unreadable = stub(() => v2Response([{ ...arcAccept(), maxAmountRequired: { value: "100000" } }]), () => Response.json(passVerdict()));
  await rejectsBlocked(
    guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl: unreadable.fetchImpl }),
    (error) => assert.equal(error.blocking[0]?.code, "challenge_mismatch"),
  );
});

/* ---- channels the guard cannot read, and every channel it releases ---- */

test("G-2: a PAYMENT-REQUIRED header the guard cannot decode is a block, never passed through", async () => {
  const v1Body = JSON.stringify({ x402Version: 1, accepts: [{ ...arcAccept(), maxAmountRequired: "100000" }] });
  const evilHeader = encode(v2Challenge([arcAccept({ payTo: otherPayee })]));
  for (const header of [`${evilHeader}!`, `${encode(v2Challenge([arcAccept()]))}, ${evilHeader}`, "not a challenge", "{\"x402Version\":2"]) {
    const { fetchImpl } = stub(
      () => new Response(v1Body, { status: 402, headers: { "PAYMENT-REQUIRED": header, "content-type": "application/json" } }),
      () => Response.json(passVerdict()),
    );
    await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl }), (error) => {
      assert.equal(error.unavailable, false, header);
      assert.equal(error.blocking[0]?.code, "challenge_unreadable", header);
      assert.match(error.blocking[0]?.detail ?? "", /PAYMENT-REQUIRED/);
    });
  }
});

test("G-3: a header whose accepts is not an array is a block, whatever the body holds", async () => {
  const v1Body = JSON.stringify({ x402Version: 1, accepts: [{ ...arcAccept(), maxAmountRequired: "100000" }] });
  for (const challenge of [
    { x402Version: 2, accepts: { 0: arcAccept({ payTo: otherPayee }) } },
    { x402Version: 2, error: "no accepts at all" },
    [arcAccept()],
  ]) {
    const { fetchImpl } = stub(
      () => new Response(v1Body, { status: 402, headers: { "PAYMENT-REQUIRED": encode(challenge) } }),
      () => Response.json(passVerdict()),
    );
    await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl }), (error) => {
      assert.equal(error.blocking[0]?.code, "challenge_unreadable", JSON.stringify(challenge));
    });
  }
});

test("with a header and a body, every released channel holds only the verified accept", async () => {
  const v1Arc = { ...arcAccept(), amount: undefined, maxAmountRequired: "100000", resource };
  const v1Base = { ...v1Arc, network: "base", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", payTo: otherPayee };
  const both = stub(
    () => new Response(JSON.stringify({ x402Version: 1, error: "pay", accepts: [v1Base, v1Arc] }), {
      status: 402, headers: { "PAYMENT-REQUIRED": encode(v2Challenge([...otherNetworkAccepts(), arcAccept()])) },
    }),
    () => Response.json(passVerdict()),
  );
  const res = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl: both.fetchImpl });
  assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept()]);
  const body = await res.json() as Record<string, unknown>;
  assert.deepEqual(body.accepts, [JSON.parse(JSON.stringify(v1Arc))]);
  assert.equal(body.error, "pay");

  // A body list the guard cannot read, or one under paymentRequirements, is emptied, not passed through.
  for (const sellerBody of [
    { x402Version: 1, accepts: { 0: arcAccept({ payTo: otherPayee }) } },
    { x402Version: 1, paymentRequirements: [v1Base] },
  ]) {
    const { fetchImpl } = stub(
      () => new Response(JSON.stringify(sellerBody), { status: 402, headers: { "PAYMENT-REQUIRED": encode(v2Challenge([arcAccept()])) } }),
      () => Response.json(passVerdict()),
    );
    const released = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl });
    assert.deepEqual(decode(released.headers.get("payment-required")).accepts, [arcAccept()]);
    const releasedBody = await released.json() as Record<string, unknown>;
    for (const key of ["accepts", "paymentRequirements"]) {
      if (key in sellerBody) assert.deepEqual(releasedBody[key], [], `${key} is emptied`);
    }
  }

  // A blank header carries nothing and is dropped; the body is what gets checked.
  const blank = stub(
    () => new Response(JSON.stringify({ x402Version: 1, accepts: [v1Arc] }), { status: 402, headers: { "PAYMENT-REQUIRED": " " } }),
    () => Response.json(passVerdict()),
  );
  const fromBody = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl: blank.fetchImpl });
  assert.equal(fromBody.headers.get("payment-required"), null);
  assert.equal(((await fromBody.json()) as { accepts: unknown[] }).accepts.length, 1);
});

/* ---- a stock x402 client reads the rebuilt 402 (offline: no network, no RPC, no funds) ---- */

/** A throwaway in-memory key. Any on-chain read would throw: none is needed to sign. */
function offlineSigner() {
  const account = privateKeyToAccount(generatePrivateKey());
  const signer = toClientEvmSigner(account, {
    readContract: async () => { throw new Error("offline test: no RPC"); },
  });
  return { account, signer };
}

type Eip3009Payload = {
  authorization: { from: Hex; to: Hex; value: string; validAfter: string; validBefore: string; nonce: Hex };
  signature: Hex;
};

test("@x402/core reads the rebuilt v2 header, its default selector picks the Arc accept, and @x402/evm signs it", async () => {
  const { account, signer } = offlineSigner();
  const client = registerExactEvmScheme(new x402Client(), { signer });
  const http = new x402HTTPClient(client);
  const accepts = [...otherNetworkAccepts(), arcAccept()];

  // Without the guard, the default selector takes the first EVM accept it supports.
  const raw = v2Response(accepts);
  const rawRequired = http.getPaymentRequiredResponse((name) => raw.headers.get(name));
  assert.equal(client.selectPaymentRequirements(2, rawRequired.accepts).network, "eip155:8453");

  const { fetchImpl } = stub(() => v2Response(accepts), () => Response.json(passVerdict()));
  const released = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  const header = released.headers.get("payment-required");
  assert.ok(header);
  // The official decoder, strict base64 check included.
  assert.deepEqual(decodePaymentRequiredHeader(header).accepts, [arcAccept()]);
  const required = http.getPaymentRequiredResponse((name) => released.headers.get(name), await released.json());
  assert.equal(required.x402Version, 2);
  assert.deepEqual(required.resource, v2Challenge(accepts).resource);
  assert.deepEqual(client.selectPaymentRequirements(required.x402Version, required.accepts), arcAccept());

  const payload = await http.createPaymentPayload(required);
  assert.equal(payload.x402Version, 2);
  assert.deepEqual(payload.accepted, arcAccept());
  const { authorization, signature } = payload.payload as unknown as Eip3009Payload;
  assert.equal(authorization.from, account.address);
  assert.equal(authorization.to, getAddress(payee));
  assert.equal(authorization.value, "100000");
  // An EIP-3009 transfer of 0.1 USDC on Arc mainnet (chain 5042), signed by the throwaway key.
  const signer_ = await recoverTypedDataAddress({
    domain: { name: "USDC", version: "2", chainId: 5042, verifyingContract: getAddress(ARC_MAINNET_USDC) },
    types: authorizationTypes,
    primaryType: "TransferWithAuthorization",
    message: {
      from: getAddress(authorization.from),
      to: getAddress(authorization.to),
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce,
    },
    signature,
  });
  assert.equal(signer_, account.address);
  // The retry header round-trips through the official codec.
  const retry = http.encodePaymentSignatureHeader(payload);
  assert.deepEqual(decodePaymentSignatureHeader(retry["PAYMENT-SIGNATURE"]).accepted, arcAccept());
});

test("@x402/core reads the rebuilt v1 body and selects the Arc accept; @x402/evm 2.6.0 has no v1 signer for Arc", async () => {
  const { signer } = offlineSigner();
  const v1Arc = {
    scheme: "exact", network: ARC_MAINNET_NETWORK, asset: ARC_MAINNET_USDC, payTo: payee, maxAmountRequired: "100000",
    resource, description: "Search", mimeType: "application/json", maxTimeoutSeconds: 60, extra: { name: "USDC", version: "2" },
  };
  const v1Base = { ...v1Arc, network: "base", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", payTo: otherPayee };
  const sellerBody = { x402Version: 1, error: "X-PAYMENT header is required", accepts: [v1Base, v1Arc] };

  // The stock registration covers v1 named networks only, so without the guard it takes base.
  const stock = registerExactEvmScheme(new x402Client(), { signer });
  assert.equal(stock.selectPaymentRequirements(1, sellerBody.accepts).network, "base");

  const { fetchImpl } = stub(() => Response.json(sellerBody, { status: 402 }), () => Response.json(passVerdict()));
  const released = await guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl });
  const required = new x402HTTPClient(stock).getPaymentRequiredResponse((name) => released.headers.get(name), await released.json());
  assert.equal(required.x402Version, 1);
  assert.deepEqual(required.accepts, [v1Arc]);
  // @x402/evm 2.6.0 names no v1 network for Arc mainnet, so its stock v1 client cannot pay it at all.
  assert.throws(() => stock.selectPaymentRequirements(1, required.accepts), /No network\/scheme registered/);

  // A client that registers a v1 exact scheme under Arc's CAIP-2 id selects the Arc accept...
  const arcV1 = new x402Client().registerV1(ARC_MAINNET_NETWORK, new ExactEvmSchemeV1(signer));
  assert.deepEqual(arcV1.selectPaymentRequirements(1, required.accepts), v1Arc);
  // ...but the official v1 signer has no chain id for it: no v1 payload can be built for Arc with @x402/evm.
  await assert.rejects(arcV1.createPaymentPayload(required), /Unsupported v1 network/);
});

test("a 5xx carrying a block preflight is a refusal even with allow; any other 5xx stays unavailable", async () => {
  const unreachable = {
    error: { code: "endpoint_unreachable", message: "The endpoint did not answer." },
    resource,
    method: "GET",
    preflight: {
      result: "block",
      blocking: [{ code: "endpoint_unreachable", detail: "Endpoint did not respond to the probe request." }],
      notes: [],
      checks: [
        { code: "endpoint_unreachable", status: "tripped", detail: "Endpoint did not respond to the probe request." },
        { code: "no_402_response", status: "not_reported", reason: "precondition_failed" },
      ],
      summary: { total: 9, tripped: 1, clear: 0, notReported: 8 },
      offer: null,
    },
  };
  for (const failMode of ["allow", "block"] as const) {
    const { fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(unreachable, { status: 502 }));
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: failMode, fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, false, `${failMode}: Veyra's refusal is a block`);
        assert.equal(error.unavailableReason, undefined);
        assert.equal(error.status, 502);
        assert.equal(error.refusalCode, "endpoint_unreachable");
        assert.equal(error.blocking[0]?.code, "endpoint_unreachable");
        assert.equal(error.checks[0]?.status, "tripped");
      },
    );
  }

  // Not a refusal: no preflight, a pass preflight, or a body that is not JSON.
  const notRefusals: Array<() => Response> = [
    () => Response.json({ error: { code: "unavailable", message: "The Trust API cannot answer right now." } }, { status: 503 }),
    () => Response.json({ ...unreachable, preflight: { ...unreachable.preflight, result: "pass", blocking: [] } }, { status: 500 }),
    () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }),
  ];
  for (const reply of notRefusals) {
    const raw = new Response("402-body", { status: 402, headers: { "PAYMENT-REQUIRED": "raw" } });
    const allowMode = stub(() => raw, reply);
    const allowed = await guardedFetch(resource, { method: "GET" }, {
      budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: "allow", fetchImpl: allowMode.fetchImpl,
    });
    assert.equal(allowed, raw, "a 5xx without a block preflight is Veyra being unavailable");

    const blockMode = stub(() => v2Response([arcAccept()]), reply);
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, fetchImpl: blockMode.fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, true);
        assert.equal(error.unavailableReason, "server_error");
      },
    );
  }
});

test("R2-C2: Veyra's refusal of a 402 it cannot read is a block even with allow", async () => {
  const unreadable = {
    error: { code: "no_payable_challenge", message: "The endpoint published no payment option Veyra can evaluate." },
    resource,
    method: "GET",
    preflight: {
      result: "block",
      blocking: [{ code: "challenge_unparseable", detail: "HTTP 402 challenge could not be parsed as a valid x402 offer." }],
      notes: [],
      checks: [
        { code: "endpoint_unreachable", status: "clear" },
        { code: "no_402_response", status: "clear", measured: 402 },
        { code: "challenge_unparseable", status: "tripped", detail: "HTTP 402 challenge could not be parsed as a valid x402 offer." },
      ],
      summary: { total: 9, tripped: 1, clear: 2, notReported: 6 },
      offer: null,
    },
  };
  for (const failMode of ["allow", "block"] as const) {
    const { fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(unreadable, { status: 422 }));
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 0.25, verdictUrl, onVeyraUnavailable: failMode, fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, false, failMode);
        assert.equal(error.refusalCode, "no_payable_challenge");
        assert.equal(error.blocking[0]?.code, "challenge_unparseable");
      },
    );
  }
});

test("the default verdict timeout leaves room for Veyra's 10 s limit on the seller", () => {
  assert.equal(DEFAULT_VERDICT_TIMEOUT_MS, 20_000);
});

test("R2-G5: an offer that disagrees with payTo or priceUsdc, or exceeds the budget, releases nothing", async () => {
  const release = async (verdict: VeyraVerdictResponse, accepts: Accept[], budgetUsdc = 1) => {
    const { fetchImpl } = stub(() => v2Response(accepts), () => Response.json(verdict));
    return guardedFetch(resource, { method: "GET" }, { budgetUsdc, verdictUrl, fetchImpl });
  };
  const mismatch = (error: VeyraBlockedError) => assert.equal(error.blocking[0]?.code, "challenge_mismatch");

  // The offer names a payee the verdict's payTo does not.
  await rejectsBlocked(release(passVerdict({ payTo: otherPayee.toLowerCase() }), [arcAccept({ payTo: otherPayee })]), (error) => {
    mismatch(error);
    assert.match(error.blocking[0]?.detail ?? "", /one payee in preflight\.offer and another in payTo/);
  });
  // The offer states an amount priceUsdc does not.
  await rejectsBlocked(release(passVerdict({ amountAtomic: "200000" }), [arcAccept({ amount: "200000" })]), (error) => {
    mismatch(error);
    assert.match(error.blocking[0]?.detail ?? "", /one amount in preflight\.offer and another in priceUsdc/);
  });
  // The offer and priceUsdc agree, but on more than the caller's budget.
  const overBudget = { ...passVerdict({ amountAtomic: "4000000" }), priceUsdc: 4 };
  await rejectsBlocked(release(overBudget, [arcAccept({ amount: "4000000" })], 1), (error) => {
    mismatch(error);
    assert.match(error.blocking[0]?.detail ?? "", /above your budget of 1000000 atomic USDC/);
  });
  // The fallback for older servers keeps to the budget as well.
  const olderOverBudget = { ...passVerdict(undefined), priceUsdc: 4 };
  await rejectsBlocked(release(olderOverBudget, [arcAccept({ amount: "4000000" })], 1), mismatch);
  // An accept whose amount is not a plain decimal figure is never released.
  await rejectsBlocked(release(passVerdict(), [arcAccept({ amount: "0x186a0" })]), mismatch);
  // Agreement within the budget still releases the one accept.
  const res = await release(passVerdict(), [arcAccept()], 1);
  assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept()]);
});

/* ---- round 3: what a pass may release ---- */

test("A3-T1: an accept whose window is not the whole number of seconds Veyra evaluated is not released", async () => {
  const release = (accept: Accept, offer: Record<string, unknown> = {}) => {
    const { fetchImpl } = stub(() => v2Response([accept]), () => Response.json(passVerdict(offer)));
    return guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl });
  };
  const mismatch = (error: VeyraBlockedError) => {
    assert.equal(error.unavailable, false);
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
  };
  // @x402/evm signs validBefore = now + maxTimeoutSeconds: the text "60" is joined to the time, not added.
  for (const window of ["60", 60.5, 0, -60, null, [60], 2 ** 60, undefined]) {
    await rejectsBlocked(release(arcAccept({ maxTimeoutSeconds: window })), (error) => {
      mismatch(error);
      assert.match(error.blocking[0]?.detail ?? "", /maxTimeoutSeconds/);
    });
  }
  // A whole number of seconds that is not the one evaluated is not released either.
  await rejectsBlocked(release(arcAccept({ maxTimeoutSeconds: 3600 })), mismatch);
  // A verdict whose offer names a window that is not a whole number releases nothing.
  for (const named of ["60", 60.5, -1]) {
    await rejectsBlocked(release(arcAccept(), { maxTimeoutSeconds: named }), (error) => {
      mismatch(error);
      assert.match(error.blocking[0]?.detail ?? "", /maxTimeoutSeconds in preflight\.offer/);
    });
  }
  // A verdict that names no window (an older server) still needs one a client signs as written.
  const older = await release(arcAccept({ maxTimeoutSeconds: 3600 }), { maxTimeoutSeconds: null });
  assert.deepEqual(decode(older.headers.get("payment-required")).accepts, [arcAccept({ maxTimeoutSeconds: 3600 })]);
  await rejectsBlocked(release(arcAccept({ maxTimeoutSeconds: "3600" }), { maxTimeoutSeconds: null }), mismatch);

  // The evaluated window is released, and the stock client signs an authorization that ends within it.
  const released = await release(arcAccept());
  const { signer } = offlineSigner();
  const http = new x402HTTPClient(registerExactEvmScheme(new x402Client(), { signer }));
  const before = Math.floor(Date.now() / 1000);
  const payload = await http.createPaymentPayload(http.getPaymentRequiredResponse((name) => released.headers.get(name)));
  const { authorization } = payload.payload as unknown as Eip3009Payload;
  assert.equal(authorization.to, getAddress(payee));
  assert.ok(BigInt(authorization.validBefore) <= BigInt(before + 60 + 5), `validBefore ${authorization.validBefore}`);
});

test("A3-G1/G2: a pass whose offer is not Arc mainnet USDC \"exact\", or whose network is another, releases nothing", async () => {
  const BASE = "eip155:8453";
  const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const OTHER_TOKEN_ON_ARC = `0x${"e1".repeat(20)}`;
  const release = (verdict: VeyraVerdictResponse, accepts: Accept[]) => {
    const { fetchImpl } = stub(() => v2Response(accepts), () => Response.json(verdict));
    return guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, fetchImpl });
  };
  const notArcUsdc = (error: VeyraBlockedError) => {
    assert.equal(error.unavailable, false);
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
    assert.match(error.blocking[0]?.detail ?? "", /not the Arc mainnet USDC "exact" offer/);
  };
  // The offer names Base while the verdict's network says Arc: the Base accept is not released.
  await rejectsBlocked(release(passVerdict({ network: BASE, asset: BASE_USDC }), [arcAccept(), arcAccept({ network: BASE, asset: BASE_USDC })]), notArcUsdc);
  // The offer names another token on Arc.
  await rejectsBlocked(release(passVerdict({ asset: OTHER_TOKEN_ON_ARC }), [arcAccept(), arcAccept({ asset: OTHER_TOKEN_ON_ARC, extra: { name: "EURC", version: "2" } })]), notArcUsdc);
  // The offer names another scheme.
  await rejectsBlocked(release(passVerdict({ scheme: "upto" }), [arcAccept({ scheme: "upto" })]), notArcUsdc);
  // The verdict's own network is another one.
  await rejectsBlocked(release({ ...passVerdict(), network: BASE }, [arcAccept()]), (error) => {
    assert.equal(error.blocking[0]?.code, "challenge_mismatch");
    assert.match(error.blocking[0]?.detail ?? "", /network other than Arc mainnet/);
  });
  // The honest shape is released, and so is a verdict that names no network.
  for (const verdict of [passVerdict(), { ...passVerdict(), network: undefined }, { ...passVerdict(), network: null }]) {
    const res = await release(verdict, [arcAccept(), arcAccept({ network: BASE, asset: BASE_USDC })]);
    assert.deepEqual(decode(res.headers.get("payment-required")).accepts, [arcAccept()]);
  }
});

test("A3-G3: a pass that reports a tripped check is a block, even with allow", async () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["blocking", { blocking: [{ code: "payto_differs_from_catalog", detail: "Live payee differs from catalogued payee." }] }, "payto_differs_from_catalog"],
    ["checks", { checks: [{ code: "payto_differs_from_catalog", status: "tripped", detail: "Live payee differs." }] }, "payto_differs_from_catalog"],
    ["summary", { summary: { total: 9, tripped: 1, clear: 8, notReported: 0 } }, "blocked"],
    ["blocking entries that are not signals", { blocking: [1] }, "blocked"],
  ];
  for (const [label, override, code] of cases) {
    const verdict = passVerdict();
    verdict.preflight = { ...verdict.preflight!, ...override } as VeyraVerdictResponse["preflight"];
    const { fetchImpl } = stub(() => v2Response([arcAccept()]), () => Response.json(verdict));
    await rejectsBlocked(
      guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, onVeyraUnavailable: "allow", fetchImpl }),
      (error) => {
        assert.equal(error.unavailable, false, label);
        assert.equal(error.blocking[0]?.code, code, label);
        assert.match(error.message, /says pass but reports a tripped check/, label);
      },
    );
  }
});

test("A3-M1: a 402 nested too deeply to rebuild is challenge_unreadable, never another error", async () => {
  /* JSON text built by hand: JSON.parse reads this depth, JSON.stringify cannot write it. */
  const deep = (depth: number) => "[".repeat(depth) + "1" + "]".repeat(depth);
  const acceptText = JSON.stringify(arcAccept());
  const v1AcceptText = JSON.stringify({ ...arcAccept(), amount: undefined, maxAmountRequired: "100000" });
  const reply = (challenge: string, body = "{}") => () => new Response(body, {
    status: 402, headers: { "PAYMENT-REQUIRED": Buffer.from(challenge, "utf8").toString("base64") },
  });
  const cases: Array<[string, () => Response]> = [
    ["header extensions", reply(`{"x402Version":2,"accepts":[${acceptText}],"extensions":{"deep":${deep(20_000)}}}`)],
    ["header resource", reply(`{"x402Version":2,"resource":{"url":"${resource}","deep":${deep(20_000)}},"accepts":[${acceptText}]}`)],
    ["the matched accept's extra", reply(`{"x402Version":2,"accepts":[${acceptText.replace('"version":"2"}', `"version":"2","deep":${deep(20_000)}}`)}]}`)],
    ["a v1 body beside the header", reply(`{"x402Version":2,"accepts":[${acceptText}]}`, `{"x402Version":1,"accepts":[${v1AcceptText}],"deep":${deep(20_000)}}`)],
  ];
  for (const [label, upstream] of cases) {
    for (const onVeyraUnavailable of ["block", "allow"] as const) {
      const { fetchImpl } = stub(upstream, () => Response.json(passVerdict()));
      await rejectsBlocked(guardedFetch(resource, { method: "GET" }, { budgetUsdc: 1, verdictUrl, onVeyraUnavailable, fetchImpl }), (error) => {
        assert.equal(error.unavailable, false, label);
        assert.equal(error.blocking[0]?.code, "challenge_unreadable", label);
      });
    }
  }
});
