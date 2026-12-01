/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */

/**
 * The published JSON Schema of `preflight`, shared by the verdict's catalogue
 * schema and the OpenAPI document so the two cannot describe different shapes.
 *
 * Kept free of imports on purpose: pricing.ts reads it, and pricing.ts is read
 * by modules that must not load the preflight engine. The code list is checked
 * against PREFLIGHT_BLOCKING_CODES by scripts/arc-trust-api-tests.mts.
 */

/** Every condition a preflight evaluates, in the order `checks` reports them. */
export const PUBLISHED_PREFLIGHT_CODES = [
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

export const PUBLISHED_PREFLIGHT_NOTE_CODES = [
  "missing_input_schema",
  "missing_output_schema",
  "provider_undocumented",
  "price_changed",
  "no_reputation_data",
  "no_catalog_reference",
  "no_saved_check",
  "reference_unavailable",
  "price_not_quoted",
  "offer_not_first",
] as const;

export const PUBLISHED_NOT_REPORTED_REASONS = [
  "no_catalog_reference",
  "no_saved_check",
  "reference_unavailable",
  "precondition_failed",
  "price_unknown",
  "not_applicable",
] as const;

export const PUBLISHED_REFERENCE_SOURCES = [
  "arc_offer_index",
  "arc_offer_checks",
  "x402_endpoint_observations",
  "caller_budget",
  "arc_mainnet",
] as const;

/** The sentence every surface uses for what pass means. */
export const PREFLIGHT_MEANING_SENTENCE =
  "pass means no concrete reason not to pay was found. It is not an endorsement of the seller and does not test delivery after payment. Veyra never pays and never holds funds; payment happens in your own x402 client under your own rules.";

const SIGNAL_SCHEMA = {
  type: "object",
  properties: {
    code: { type: "string" },
    detail: { type: "string" },
    meta: { type: "object", additionalProperties: { type: ["string", "number", "null"] } },
  },
  required: ["code", "detail"],
} as const;

export const PREFLIGHT_CHECK_SCHEMA = {
  type: "object",
  description: "One evaluated condition. `tripped` holds exactly when the code is in `blocking`; `not_reported` means it was not measured and is never a pass.",
  properties: {
    code: { type: "string", enum: PUBLISHED_PREFLIGHT_CODES },
    status: { type: "string", enum: ["clear", "tripped", "not_reported"] },
    reason: {
      type: "string",
      enum: PUBLISHED_NOT_REPORTED_REASONS,
      description: "Present only when status is not_reported.",
    },
    measured: { type: ["string", "number", "null"], description: "The live value compared. Addresses are lowercase; USDC is a 6-decimal string." },
    reference: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: PUBLISHED_REFERENCE_SOURCES,
          description: "Payee references come from arc_offer_index (the catalogue) and arc_offer_checks (the saved scheduled checks). x402_endpoint_observations is no longer produced; it stays listed so older answers still validate.",
        },
        value: { type: ["string", "number"] },
        observedAt: { type: ["string", "null"] },
      },
      required: ["source", "value"],
    },
    detail: { type: "string", description: "The blocking signal's text, when tripped." },
  },
  required: ["code", "status"],
} as const;

export const PREFLIGHT_OFFER_SCHEMA = {
  type: ["object", "null"],
  description: "The exact Arc mainnet USDC accept that was evaluated, with lowercase addresses. Pay only this accept, from an x402 v2 client restricted to eip155:5042 or through veyra-trust-guard. Null on refusals.",
  properties: {
    scheme: { type: "string" },
    network: { type: "string" },
    asset: { type: "string" },
    payTo: { type: "string" },
    amountAtomic: { type: "string" },
    maxTimeoutSeconds: { type: ["integer", "null"] },
  },
  required: ["scheme", "network", "asset", "payTo", "amountAtomic", "maxTimeoutSeconds"],
} as const;

export const VERDICT_PREFLIGHT_SCHEMA = {
  type: "object",
  description: `The answer to act on. ${PREFLIGHT_MEANING_SENTENCE} block means at least one check tripped: do not pay. Payee comparisons are made only when a catalogue or saved-check record exists; otherwise the check is not_reported and a note says why.`,
  properties: {
    result: { type: "string", enum: ["block", "pass"], description: "block if and only if summary.tripped > 0." },
    blocking: { type: "array", items: SIGNAL_SCHEMA, description: "One signal per tripped check, codes from `checks`." },
    notes: {
      type: "array",
      items: { ...SIGNAL_SCHEMA, properties: { ...SIGNAL_SCHEMA.properties, code: { type: "string", enum: PUBLISHED_PREFLIGHT_NOTE_CODES } } },
      description: "Facts that do not block on their own.",
    },
    checks: {
      type: "array",
      items: PREFLIGHT_CHECK_SCHEMA,
      description: "Exactly one entry per condition, in a fixed order. Read its length rather than assuming a count.",
    },
    summary: {
      type: "object",
      properties: {
        total: { type: "integer" },
        tripped: { type: "integer" },
        clear: { type: "integer" },
        notReported: { type: "integer" },
      },
      required: ["total", "tripped", "clear", "notReported"],
    },
    offer: PREFLIGHT_OFFER_SCHEMA,
    meaning: { type: "string", description: "The sentence above, carried in every answer." },
    evaluatedAt: { type: "string", format: "date-time" },
  },
  required: ["result", "blocking", "notes"],
} as const;

/** A refusal that is a fact about the seller: 422 or 502 with a preflight. */
export const REFUSAL_WITH_PREFLIGHT_SCHEMA = {
  type: "object",
  description: "The seller could not be evaluated as payable. The status and error.code say why; preflight.result is always block and preflight.offer is null.",
  properties: {
    error: {
      type: "object",
      properties: { code: { type: "string" }, message: { type: "string" } },
      required: ["code", "message"],
    },
    resource: { type: ["string", "null"] },
    probedUrl: { type: "string", description: "The URL that was requested, trailing slash and query as given." },
    method: { type: ["string", "null"] },
    preflight: VERDICT_PREFLIGHT_SCHEMA,
  },
  required: ["error", "preflight"],
} as const;

/** Input errors, rate limits and Veyra being unavailable. Never a verdict. */
export const PLAIN_ERROR_SCHEMA = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: { code: { type: "string" }, message: { type: "string" } },
      required: ["code", "message"],
    },
  },
  required: ["error"],
} as const;
