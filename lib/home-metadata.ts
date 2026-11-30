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
