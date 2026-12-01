/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { BRAND } from "./brand.ts";

export const HOME_HEADLINE = "Check any x402 endpoint before your agent pays";
export const HOME_TITLE = `${BRAND.name} — ${HOME_HEADLINE}`;
export const HOME_DESCRIPTION =
  "Inspect the live Arc Mainnet USDC HTTP 402 payment challenge, price, and payee of any x402 endpoint before your agent pays.";
/** The lede under the home headline. A check makes several unpaid requests
 *  (usually one to read the 402 and one scored probe; Auto-detect tries GET
 *  and POST), so it never states a count. The payee is compared only when a
 *  catalogue row or a saved check exists. */
export const HOME_LEDE =
  `Unpaid requests read the live HTTP 402 challenge and check its Arc network, its USDC price against your budget, and its payee against the catalogue and ${BRAND.name}’s saved checks when a record exists. You get PASS or BLOCK, with every condition it evaluated.`;

/** The lede on a phone, so the form and its Run button sit above the fold;
 *  HOME_LEDE follows the form there, in the details. */
export const HOME_LEDE_SHORT = "Unpaid requests read the live HTTP 402. You get PASS or BLOCK, with every condition it evaluated.";

export const DEVELOPERS_TITLE = "API & MCP";
export const DEVELOPERS_DESCRIPTION =
  "Call Veyra's free x402 preflight from your agent: MCP server, REST endpoint and the veyra-trust-guard fetch wrapper, with the full preflight field reference.";

/** The site card at /opengraph-image (app/opengraph-image.tsx). Pages inside
 *  the (instrument) route group do not inherit it once they set their own
 *  openGraph, so they name it. */
export const SITE_OPEN_GRAPH_IMAGE = {
  url: "/opengraph-image",
  type: "image/png",
  width: 1200,
  height: 630,
  alt: `${BRAND.name} · ${HOME_HEADLINE}`,
};
