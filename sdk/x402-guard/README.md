# veyra-trust-guard

> **Do not use 0.1.0 or 0.0.0-stage.** 0.1.0 returns the seller's `402` unfiltered and treats refusals as "Veyra unavailable", so with `onVeyraUnavailable: "allow"` a refusal lets the raw `402` through. Use 0.2.0 or later.

A fail-closed `fetch` wrapper for x402 buyers. When an endpoint answers `402 Payment Required`, the guard asks Veyra's free Arc mainnet preflight (`POST /api/x402/v1/verdict`) before your x402 client signs anything. Veyra never pays and never holds funds: payment happens in your own x402 client under your own rules.

> `preflight.result === "pass"` means **no concrete reason not to pay was found**. It is not an endorsement of the seller and does not test delivery after payment.

## What the guard does on a 402

| Veyra's answer | What the guard does |
| --- | --- |
| `200`, `preflight.result: "pass"` | Returns a rebuilt `402` that holds **only** the Arc mainnet USDC accept Veyra evaluated (`preflight.offer`: scheme, network, asset, payee and amount must all match, and so must every amount the accept states, `amount` and `maxAmountRequired`, and its `maxTimeoutSeconds`). Every other accept and network is dropped from the `PAYMENT-REQUIRED` header and from the body alike, so neither an x402 v2 nor a v1 client can sign a different payee or price. |
| `200`, `preflight.result: "block"`, or a `pass` that still reports a tripped check (a non-empty `blocking`, a check whose `status` is `tripped`, or `summary.tripped` above 0) | Throws `VeyraBlockedError` with `blocking`, `notes` and `checks`. |
| Any other `4xx` (for example `422 arc_mainnet_not_offered`, `422 no_payable_challenge`, `400 budget_invalid`) | Throws `VeyraBlockedError` with `unavailable: false`, `refusalCode` and the refusal's `preflight.blocking` when present. This is a block whatever `onVeyraUnavailable` says. |
| A `5xx` whose JSON body carries a block `preflight` (`502 endpoint_unreachable`: Veyra could not reach the seller) | The same refusal: `unavailable: false`, a block whatever `onVeyraUnavailable` says. The seller has just answered your client, so failing to answer Veyra's probe is not a reason to fail open. |
| Network error, timeout, any other `5xx`, `429`, a body that is not JSON, or a `403` security challenge page (`text/html` or `x-vercel-mitigated`) | Veyra could not answer. By default throws `VeyraBlockedError` with `unavailable: true` and `unavailableReason`. |

The guard also blocks, before asking Veyra:

- `method_unsupported`: the request method is not `GET` or `POST` (Veyra checks only those), or the deprecated `method` option disagrees with the real request method.
- `resource_credentials_unsupported`: the URL carries `user:password@`.

Veyra is asked about the URL your `fetch` requested, as the URL parser reads it (`new URL(input).href`), not about the text as written. A string that ends in a Unicode space such as U+00A0 is requested with that space percent-encoded into the path, and that path is the one Veyra checks.

And after a pass, when the seller's live `402` does not hold what Veyra evaluated:

- `challenge_mismatch`: no accept matches the evaluated offer, or the `402` carries more than one distinct Arc mainnet USDC offer. An accept whose `amount` and `maxAmountRequired` differ does not match: a v2 client signs one and a v1 client the other. Every amount an accept states must be a plain decimal figure within your `budgetUsdc`. Its `maxTimeoutSeconds` must be a whole number of seconds written as a JSON number, and the one `preflight.offer` names: a client adds it to the current time to set how long the authorization it signs is valid, and a window written as text is joined to the time instead of added.
- `challenge_mismatch` too when the verdict contradicts itself or your budget: `preflight.offer` is not an Arc mainnet USDC `exact` offer (`eip155:5042`, `0x3600000000000000000000000000000000000000`), the verdict's `network` is another network, `preflight.offer` names another payee than `payTo` or another amount than `priceUsdc`, or an amount above `budgetUsdc`. The guard does not rely on the server alone to keep your budget.
- `challenge_unreadable`: a `PAYMENT-REQUIRED` header is present but is not a base64 JSON challenge with an `accepts` array (it is never passed through), neither the header (x402 v2) nor the body (x402 v1) has readable accepts, or the `402` is nested too deeply to rebuild. Every block is a `VeyraBlockedError`, never another error.

When Veyra was quoted `0` for its empty probe (per-request pricing), an Arc accept from the same payee is released only if every amount it states is within your `budgetUsdc`.

The tests feed the rebuilt `402` to the stock `@x402/core` 2.6.0 client, offline. For the x402 v2 header, its decoder reads the rebuilt header, its default selector picks the Arc accept, and `@x402/evm` signs the payment with a throwaway key. For an x402 v1 body, `@x402/core` parses the rebuilt body and selects the Arc accept, but `@x402/evm` 2.6.0 has no v1 signer for Arc mainnet, so no stock v1 client can pay on Arc, guarded or not. Veyra's verdict therefore blocks a `402` that a client reads as anything but x402 v2 (`arc_mainnet_usdc_missing`), and the guard throws `VeyraBlockedError` for it.

## Reading the checks

Each verdict carries `preflight.checks`: one entry per block condition, in a fixed order, with `status` `clear`, `tripped` or `not_reported` (plus a `reason`). The payee comparisons (`payto_differs_from_catalog`, `payto_differs_from_last_check`) are made **only when a reference exists**. With no catalogue row or saved check they are `not_reported`, not `clear`. Read `summary.notReported` before treating a pass as broad coverage. `VeyraBlockedError.checks` carries the same list; on pass, use the `onVerdict` callback.

## Fail-open is opt-in

`onVeyraUnavailable` defaults to `"block"`. With `"allow"`, when Veyra cannot answer, the guard returns the **raw, unfiltered** `402`: it is fail-open, and your client may then pay any accept it likes. A refusal from Veyra still blocks, including `502 endpoint_unreachable` with its block preflight. A cancel through your own `AbortSignal` is passed through as the abort, never turned into `allow`.

`verdictTimeoutMs` defaults to 20 seconds (`DEFAULT_VERDICT_TIMEOUT_MS`). Veyra gives a seller 10 seconds in all to answer its reads, then answers `502 endpoint_unreachable` with a block preflight, so a slow seller is refused before the guard gives up. Keep `verdictTimeoutMs` well above 10 seconds: when the guard gives up first, a slow seller counts as "Veyra unavailable", and `"allow"` then returns the raw `402`.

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

## Changes in 0.2.0

The behaviour changes in ways callers of 0.1.0 can notice, so this is a minor release. 0.1.0 and 0.0.0-stage must not be used.

- On pass, the returned `402` holds only the evaluated Arc accept, in the `PAYMENT-REQUIRED` header and in the body. 0.1.0 returned the seller's `402` untouched.
- Every amount an accept states must match: an accept whose `amount` and `maxAmountRequired` differ is a `challenge_mismatch`.
- The accept's `maxTimeoutSeconds` must be a whole number of seconds written as a number, and the one `preflight.offer` names; otherwise it is a `challenge_mismatch`.
- `preflight.offer` must be an Arc mainnet USDC `exact` offer on the network the verdict names, agree with the verdict's `payTo` and `priceUsdc`, and stay within `budgetUsdc`; otherwise nothing is released.
- A `pass` that still reports a tripped check in `blocking`, `checks` or `summary` is a block.
- A `PAYMENT-REQUIRED` header that cannot be decoded, or whose `accepts` is not an array, is `challenge_unreadable`. It is never passed through. So is a `402` nested too deeply to rebuild, which threw a `RangeError` before.
- Any `4xx` refusal from Veyra is a block, even with `onVeyraUnavailable: "allow"`, and so is a `5xx` that carries a block preflight (`502 endpoint_unreachable`). 0.1.0 treated refusals as "Veyra unavailable".
- A security challenge page is reported as `unavailableReason: "security_challenge"`.
- The real request method is checked. `PUT`, `PATCH`, `DELETE` and `HEAD` are blocked instead of being checked as `GET`.
- Veyra is asked about the URL `fetch` requested (`new URL(input).href`), not the text as written.
- The caller's `AbortSignal` is combined with the verdict timeout, which now defaults to 20 seconds (it was 15).
- `preflight.checks`, `summary`, `offer`, `meaning` and `evaluatedAt` are typed. `VeyraBlockedError` gains `checks`, `status`, `refusalCode` and `unavailableReason`.

Apache-2.0. See `LICENSE`.
