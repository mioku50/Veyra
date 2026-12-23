/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */

/** What the plugin's tests need to know about the hosted service. */

/** Every reason the free check can give for a block, in its fixed order. */
export const PREFLIGHT_BLOCKING_CODES = [
  "endpoint_unreachable",
  "no_402_response",
  "challenge_unparseable",
  "critical_failure",
  "arc_mainnet_usdc_missing",
  "multiple_arc_offers",
  "over_budget",
  "payto_differs_from_catalog",
  "payto_differs_from_last_check",
] as const;

/** The largest budget the free check accepts, in USDC. */
export const TRUST_API_MAX_BUDGET_USDC = 5;
