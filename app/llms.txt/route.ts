/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { BRAND } from "@/lib/brand";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { ARC_OPENAPI_PATH, ARC_TRUST_API } from "@/lib/x402/trust-api/arc-mainnet";
import { PREFLIGHT_PASS_DISCLAIMER } from "@/lib/x402/trust-api/preflight";

/**
 * Whether veyra-trust-guard 0.2.0 is on npm. npm serves only 0.0.0-stage and
 * 0.1.0 until the owner publishes it; set this to true in the same change.
 */
const GUARD_0_2_0_ON_NPM = false;

export function GET() {
  const origin = VEYRA_ORIGIN;
  const guardInstall = GUARD_0_2_0_ON_NPM
    ? "installed pinned with `npm install veyra-trust-guard@^0.2.0`."
    : "installed pinned with `npm install veyra-trust-guard@^0.2.0`. 0.2.0 is not on npm yet, so that install fails until it is published.";
  return new Response([
    `# ${BRAND.name}`,
    "",
    "> Read payment terms and trust evidence for x402 endpoints on Arc Mainnet.",
    "",
    "## Trust API and MCP",
    "",
    `- [Trust API OpenAPI](${origin}${ARC_OPENAPI_PATH}): request and response schemas.`,
    `- [Free verdict](${origin}/api/x402/v1/verdict): POST a resource URL to inspect its live HTTP 402. Act on \`preflight.result\`.`,
    `- [Endpoint history](${origin}${ARC_TRUST_API.history.path}): paid x402 history of an endpoint's Arc Mainnet USDC offer, ${ARC_TRUST_API.history.priceUsdc} USDC.`,
    `- [Counterparty selection](${origin}${ARC_TRUST_API.select.path}): paid ranked choice of sellers on Arc Mainnet, ${ARC_TRUST_API.select.priceUsdc} USDC.`,
    `- [API & MCP](${origin}/developers): how to call the verdict, the MCP server and the npm guard.`,
    `- [MCP](${origin}/api/mcp): Streamable HTTP for verdict, history summary and resource discovery.`,
    `- [npm guard](https://www.npmjs.com/package/veyra-trust-guard): veyra-trust-guard 0.2.0 or later, ${guardInstall} It asks the free verdict on every 402 and releases only the accept that was evaluated. Do not use 0.1.0: it returns the seller's 402 unfiltered and treats refusals as "${BRAND.name} unavailable".`,
    `- [Arc endpoints](${origin}/check): public catalogue and unpaid check results.`,
    `- [State of Arc x402](${origin}/state): observed Arc Mainnet x402 market metrics and methodology.`,
    `- [State of Arc x402 JSON](${origin}/state.json): live Arc x402 metrics (kind:"live", computedAt), recomputed every 10 minutes. \`/state.json?month=YYYY-MM\` serves a stored monthly snapshot (kind:"snapshot").`,
    `- [Agent manifest](${origin}/.well-known/veyra-agent.json): ${BRAND.name}'s public identity and capabilities.`,
    "",
    "## What a verdict means",
    "",
    `- ${PREFLIGHT_PASS_DISCLAIMER}`,
    "- `preflight.checks` lists every evaluated condition, one entry each in a fixed order, as clear, tripped or not_reported with a reason. not_reported is never a pass. Payee comparisons are made only when a catalogue or saved-check record exists.",
    "- `preflight.offer` is the exact Arc Mainnet USDC accept that was evaluated. Pay only that accept: from an x402 v2 client restricted to eip155:5042 (with @x402/evm, `registerExactEvmScheme(client, { signer, networks: [\"eip155:5042\"] })`), or through veyra-trust-guard, which hands your client a 402 holding only that accept. A client registered for every EVM network signs the first accept it supports, which can be another network's; the note `offer_not_first` says when. When that first accept exceeds your budget or uses an asset that is not a known USDC for its chain, `over_budget` blocks.",
    "- A 402 that an x402 client reads as anything but x402 v2 always blocks (`arc_mainnet_usdc_missing`): x402 v1 has no network name for Arc Mainnet, so a v1 client can sign only another network's accept.",
    "- `granted`, `decision` and `alerts` are legacy fields kept for older clients. They are not authoritative and can disagree with `preflight`.",
    "- A refusal that is a fact about the seller (HTTP 422 or 502) carries the same `preflight`, always block. HTTP 400, 429 and 503 carry none and are never a pass.",
    "",
  ].join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
