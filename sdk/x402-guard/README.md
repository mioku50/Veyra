# veyra-trust-guard

A fail-closed `fetch` wrapper for x402 buyers. When an endpoint answers `402 Payment Required`, the guard asks Veyra's free Arc mainnet preflight (`POST /api/x402/v1/verdict`) before your x402 client signs anything. Veyra never pays and never holds funds: payment happens in your own x402 client under your own rules.

> `preflight.result === "pass"` means **no concrete reason not to pay was found**. It is not an endorsement of the seller and does not test delivery after payment.

## What the guard does on a 402

| Veyra's answer | What the guard does |
| --- | --- |
| `200`, `preflight.result: "pass"` | Returns a rebuilt `402` that holds **only** the Arc mainnet USDC accept Veyra evaluated (`preflight.offer`: scheme, network, asset, payee and amount must all match). Every other accept and network is dropped, so your client cannot sign a different payee or price. |
| `200`, `preflight.result: "block"` | Throws `VeyraBlockedError` with `blocking`, `notes` and `checks`. |
| Any other `4xx` (for example `422 arc_mainnet_not_offered`, `422 no_payable_challenge`, `400 budget_invalid`) | Throws `VeyraBlockedError` with `unavailable: false`, `refusalCode` and the refusal's `preflight.blocking` when present. This is a block whatever `onVeyraUnavailable` says. |
| Network error, timeout, `5xx`, `429`, a body that is not JSON, or a `403` security challenge page (`text/html` or `x-vercel-mitigated`) | Veyra could not answer. By default throws `VeyraBlockedError` with `unavailable: true` and `unavailableReason`. |

The guard also blocks, before asking Veyra:

- `method_unsupported`: the request method is not `GET` or `POST` (Veyra checks only those), or the deprecated `method` option disagrees with the real request method.
- `resource_credentials_unsupported`: the URL carries `user:password@`.

And after a pass, when the seller's live `402` does not hold what Veyra evaluated:

- `challenge_mismatch`: no accept matches the evaluated offer, or the `402` carries more than one distinct Arc mainnet USDC offer.
- `challenge_unreadable`: neither the `PAYMENT-REQUIRED` header (x402 v2) nor the body (x402 v1) has readable accepts.

When Veyra was quoted `0` for its empty probe (per-request pricing), an Arc accept from the same payee is released only if its amount is within your `budgetUsdc`.

## Reading the checks

Each verdict carries `preflight.checks`: one entry per block condition, in a fixed order, with `status` `clear`, `tripped` or `not_reported` (plus a `reason`). The payee comparisons (`payto_differs_from_catalog`, `payto_differs_from_last_check`) are made **only when a reference exists**. With no catalogue row or saved check they are `not_reported`, not `clear`. Read `summary.notReported` before treating a pass as broad coverage. `VeyraBlockedError.checks` carries the same list; on pass, use the `onVerdict` callback.

## Fail-open is opt-in

`onVeyraUnavailable` defaults to `"block"`. With `"allow"`, when Veyra cannot answer, the guard returns the **raw, unfiltered** `402`: it is fail-open, and your client may then pay any accept it likes. A refusal from Veyra still blocks. A cancel through your own `AbortSignal` is passed through as the abort, never turned into `allow`.

## Example: wrapping an x402 `fetch` client

```ts
import { createGuardedFetch, VeyraBlockedError } from "veyra-trust-guard";

const guardedFetch = createGuardedFetch({
  budgetUsdc: 0.25,
  onVerdict: (verdict) => console.log(verdict.preflight?.summary),
});
// Pass `guardedFetch` to your x402 payment wrapper, e.g. wrapFetchWithPayment(guardedFetch, signer).
try {
  const res = await guardedFetch("https://api.aisa.one/apis/v2/apollo/labels", { method: "GET" });
} catch (error) {
  if (error instanceof VeyraBlockedError) {
    console.log(error.unavailable ? error.unavailableReason : error.blocking.map((s) => s.code));
  }
}
```

## Example: inside a Vercel AI SDK tool

```ts
import { tool } from "ai";
import { z } from "zod";
import { guardedFetch } from "veyra-trust-guard";

export const callPaidEndpoint = tool({
  description: "Call an x402 endpoint after a Veyra preflight.",
  parameters: z.object({ url: z.string().url() }),
  execute: async ({ url }) => guardedFetch(url, { method: "GET" }, { budgetUsdc: 0.25 }).then((r) => r.text()),
});
```

## Changes in 0.1.1

- On pass, the returned `402` holds only the evaluated Arc accept. 0.1.0 returned the seller's `402` untouched.
- Any `4xx` refusal from Veyra is a block, even with `onVeyraUnavailable: "allow"`.
- A security challenge page is reported as `unavailableReason: "security_challenge"`.
- The real request method is checked. `PUT`, `PATCH`, `DELETE` and `HEAD` are blocked instead of being checked as `GET`.
- The caller's `AbortSignal` is combined with the verdict timeout.
- `preflight.checks`, `summary`, `offer`, `meaning` and `evaluatedAt` are typed. `VeyraBlockedError` gains `checks`, `status`, `refusalCode` and `unavailableReason`.

Apache-2.0. See `LICENSE`.
