/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { BRAND } from "./brand.ts";

export const HOME_HEADLINE = "Check any x402 endpoint before your agent pays";
export const HOME_TITLE = `${BRAND.name} — ${HOME_HEADLINE}`;
export const HOME_DESCRIPTION =
  "Inspect the live Arc Mainnet USDC HTTP 402 payment challenge, price, and payee of any x402 endpoint before your agent pays.";
/** The one-sentence lede under the home headline. */
export const HOME_LEDE =
  "One unpaid probe reads the live HTTP 402 challenge and compares its network, USDC price and payee with the catalogue and with Veyra’s saved checks; you get PASS or BLOCK, with every condition it evaluated.";

export const DEVELOPERS_TITLE = "API & MCP";
export const DEVELOPERS_DESCRIPTION =
  "Call Veyra's free x402 preflight from your agent: MCP server, REST endpoint and the veyra-trust-guard fetch wrapper, with the full preflight field reference.";

/** The site card at /opengraph-image (app/opengraph-image.tsx). Pages inside
 *  the (instrument) route group do not inherit it once they set their own
 *  openGraph, so they name it. */
export const SITE_OPEN_GRAPH_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: `${BRAND.name} · ${HOME_HEADLINE}`,
};
