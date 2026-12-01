/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { VEYRA_ORIGIN } from "../../erc8004/veyra-registration.ts";
import { BRAND } from "../../brand.ts";
import { ARC_MAINNET_NETWORK, ARC_TRUST_API, type ArcTrustApiProduct } from "./arc-mainnet.ts";
import {
  PLAIN_ERROR_SCHEMA,
  PREFLIGHT_CHECK_SCHEMA,
  PREFLIGHT_MEANING_SENTENCE,
  REFUSAL_WITH_PREFLIGHT_SCHEMA,
  VERDICT_PREFLIGHT_SCHEMA,
} from "./preflight-schema.ts";
import { TRUST_API_PRICING } from "./pricing.ts";

const requestIdHeader = {
  description: `${BRAND.name} request identifier for support and payment reconciliation.`,
  schema: { type: "string", format: "uuid" },
};

const paidResponseHeaders = {
  "X-Veyra-Request-Id": requestIdHeader,
  "X-Veyra-Paid-With": {
    description: "Present when Circle Gateway reported successful settlement.",
    schema: { type: "string", const: "usdc" },
  },
  "PAYMENT-RESPONSE": {
    description: "Base64-encoded x402 settlement response containing success, transaction, network and payer.",
    schema: { type: "string", contentEncoding: "base64" },
  },
};

const paymentsUnavailable = {
  description: `${BRAND.name} could not offer payment terms before settlement. No payment was taken.`,
  headers: { "X-Veyra-Request-Id": requestIdHeader },
  content: {
    "application/json": {
      example: { error: "payments_unavailable", message: `${BRAND.name} cannot currently accept payment for this resource. The free verdict endpoint is unaffected.` },
    },
  },
};

/**
 * The free verdict, documented beside the paid routes because the catalogue
 * points its docsUrl here. It takes no payment and carries no x-payment-info.
 */
function verdictPathItem() {
  const entry = TRUST_API_PRICING.verdict;
  const refusal = (description: string, example: unknown) => ({
    description,
    content: { "application/json": { schema: REFUSAL_WITH_PREFLIGHT_SCHEMA, example } },
  });
  const plain = (description: string, example: unknown, headers?: Record<string, unknown>) => ({
    description,
    ...(headers ? { headers } : {}),
    content: { "application/json": { schema: PLAIN_ERROR_SCHEMA, example } },
  });
  return {
    post: {
      operationId: "verdict",
      summary: entry.description,
      description: [
        `Free, with no account and no key. ${BRAND.name} reads the endpoint's live HTTP 402 without paying and evaluates its Arc mainnet USDC offer.`,
        "Every request it sends is unpaid and carries no payment header: usually one to read the 402 and one scored probe, all within 10 seconds. Without `method` it tries the catalogued method, or POST, and then, if that finds no Arc offer, the other of GET and POST.",
        "Act on `preflight.result` and nothing else.",
        PREFLIGHT_MEANING_SENTENCE,
        "`granted`, `decision` and `alerts` are legacy fields kept for older clients. They are not authoritative and can disagree with `preflight`.",
        "`preflight.checks` lists every evaluated condition, one entry each, in a fixed order, with status clear, tripped or not_reported; not_reported is never a pass.",
        "Payee comparisons are made only when a catalogue or saved-check record exists.",
        "If you pay, pay only the accept named in `preflight.offer`, from an x402 v2 client restricted to eip155:5042 or through veyra-trust-guard: a client registered for every EVM network signs the first accept it supports, which can be another network's (the note `offer_not_first` says when). When that first accept exceeds your budget or uses an asset that is not a known USDC for its chain, `over_budget` blocks. A 402 an x402 client reads as anything but x402 v2 always blocks.",
        `A refusal that is a fact about the seller (422, 502) carries the same \`preflight\`, always block. Input errors (400), rate limits (429) and ${BRAND.name} being unavailable (503) carry none, and are never a pass.`,
      ].join(" "),
      security: [],
      "x-veyra-free": true,
      requestBody: {
        required: true,
        content: { "application/json": { schema: entry.schema.input } },
      },
      responses: {
        200: {
          description: `The verdict. The answer is \`preflight.result\`; \`granted\`, \`decision\` and \`alerts\` are legacy, non-authoritative fields. ${PREFLIGHT_MEANING_SENTENCE}`,
          headers: { "Cache-Control": { schema: { type: "string", const: "no-store" } } },
          content: { "application/json": { schema: entry.schema.output } },
        },
        400: plain(
          "The request was refused before any probe: resource_required, resource_not_a_url, resource_scheme_unsupported, resource_credentials_unsupported, method_unsupported, budget_invalid or body_invalid. Fix the input. This is not a verdict.",
          { error: { code: "budget_invalid", message: "`budgetUsdc` is outside the supported range." } },
        ),
        422: refusal(
          "The endpoint answered, but offered nothing Veyra can evaluate as payable on Arc mainnet: no_payable_challenge (no 402, or a 402 that cannot be read), arc_mainnet_not_offered or arc_quote_unavailable. preflight.result is block.",
          {
            error: { code: "arc_mainnet_not_offered", message: "The endpoint offered no usable Arc mainnet USDC option in its live x402 challenge." },
            resource: "https://seller.example/api",
            method: "POST",
            preflight: { result: "block", blocking: [{ code: "arc_mainnet_usdc_missing", detail: "No valid Arc mainnet (eip155:5042) USDC payment option is present." }], notes: [], offer: null },
          },
        ),
        429: plain(
          "Too many free verdicts from this caller. Retry after the number of seconds in Retry-After. This is not a verdict.",
          { error: { code: "rate_limited", message: "Too many free verdicts from this caller. Retry shortly." } },
          { "Retry-After": { schema: { type: "string" } } },
        ),
        502: refusal(
          "The endpoint did not answer (endpoint_unreachable), or did not finish answering within 10 seconds. preflight.result is block.",
          { error: { code: "endpoint_unreachable", message: "The endpoint did not answer." }, resource: "https://seller.example/api", method: "GET", preflight: { result: "block", offer: null } },
        ),
        503: plain(
          `${BRAND.name} could not check this endpoint. That is not a pass.`,
          { error: { code: "unavailable", message: "The Trust API cannot answer right now." } },
        ),
      },
    },
  };
}

/**
 * The OpenAPI document for Veyra's Trust API on Arc mainnet.
 *
 * Built from the same definitions the routes and their 402 challenges use, so
 * it cannot describe a request the endpoint would refuse. Circle's Agent
 * Marketplace asks for one with every listing.
 */
export function arcTrustApiOpenApi() {
  const products = Object.keys(ARC_TRUST_API) as ArcTrustApiProduct[];
  return {
    openapi: "3.1.0",
    info: {
      title: `${BRAND.name} Trust API on Arc`,
      version: "1.0.0",
      description: [
        `${BRAND.name} checks x402 sellers before an agent pays them.`,
        `The verdict (${TRUST_API_PRICING.verdict.path}) is free: it reads a seller's live 402 without paying and answers with a preflight.`,
        PREFLIGHT_MEANING_SENTENCE,
        `The other routes are paid per call with x402 v2, in USDC on Arc mainnet (${ARC_MAINNET_NETWORK}), through Circle Gateway.`,
        "A request without payment is answered 402, with the price and payment terms in the PAYMENT-REQUIRED header.",
        "A GET is answered with the same 402 and is never charged: the answer takes a POST.",
        "Pay by sending the signed payment in the PAYMENT-SIGNATURE header.",
        "Request validation runs before settlement. The answer is generated after settlement and can still fail.",
        "The API has no idempotency key. If the outcome is uncertain, reconcile the original payment before sending a new authorization.",
        "What Veyra says about a seller is its own claim, not independent truth.",
      ].join(" "),
    },
    servers: [{ url: VEYRA_ORIGIN }],
    components: {
      schemas: {
        VerdictPreflight: VERDICT_PREFLIGHT_SCHEMA,
        PreflightCheck: PREFLIGHT_CHECK_SCHEMA,
        RefusalWithPreflight: REFUSAL_WITH_PREFLIGHT_SCHEMA,
        Error: PLAIN_ERROR_SCHEMA,
      },
    },
    paths: {
      [TRUST_API_PRICING.verdict.path]: verdictPathItem(),
      ...Object.fromEntries(products.map((product) => {
      const entry = ARC_TRUST_API[product];
      const challengeResponse = {
        description: `Payment required. The PAYMENT-REQUIRED header quotes ${entry.priceUsdc} USDC on Arc mainnet through Circle Gateway.`,
        headers: {
          "X-Veyra-Request-Id": requestIdHeader,
          "PAYMENT-REQUIRED": {
            description: "Base64-encoded x402 v2 challenge with the resource and accepted payment terms.",
            schema: { type: "string", contentEncoding: "base64" },
          },
        },
      };
      return [entry.path, {
        get: {
          operationId: `arc_${product}_challenge`,
          summary: "Read the payment terms",
          responses: {
            402: challengeResponse,
            405: {
              description: "A GET carrying a payment signature is refused before settlement. Send payments with POST.",
              headers: {
                Allow: { schema: { type: "string", const: "POST" } },
                "X-Veyra-Request-Id": requestIdHeader,
              },
            },
            503: paymentsUnavailable,
          },
        },
        post: {
          operationId: `arc_${product}`,
          summary: entry.description,
          parameters: [{
            name: "PAYMENT-SIGNATURE",
            in: "header",
            description: "Base64-encoded signed x402 v2 payment. Omit to request payment terms.",
            schema: { type: "string", contentEncoding: "base64" },
          }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: entry.schema.input } },
          },
          responses: {
            200: {
              description: "The answer, after Circle Gateway accepted settlement.",
              headers: paidResponseHeaders,
              content: { "application/json": { schema: entry.schema.output } },
            },
            400: { description: "The payment header or request body failed validation before settlement." },
            402: {
              ...challengeResponse,
              description: `${challengeResponse.description} A rejected payment can also return 402 without a new challenge. Check the error code.`,
            },
            502: {
              description: "Payment processing failed with an uncertain outcome. Reconcile the original payment before sending a new authorization.",
              headers: { "X-Veyra-Request-Id": requestIdHeader },
            },
            503: {
              description: "Payment terms were unavailable before settlement, or the answer failed after settlement. Check the error body and payment headers before retrying.",
              headers: paidResponseHeaders,
              content: {
                "application/json": {
                  examples: {
                    beforeSettlement: {
                      summary: "Before settlement. No payment was taken.",
                      value: paymentsUnavailable.content["application/json"].example,
                    },
                    afterSettlement: {
                      summary: "After settlement. PAYMENT-RESPONSE and X-Veyra-Paid-With accompany this response.",
                      value: { error: { code: "unavailable", message: "The Trust API cannot answer right now." } },
                    },
                  },
                },
              },
            },
          },
          "x-payment-info": {
            protocol: "x402",
            x402Version: 2,
            network: ARC_MAINNET_NETWORK,
            asset: "USDC",
            priceUsdc: entry.priceUsdc,
            settledBy: "Circle Gateway",
          },
        },
      }];
    })),
    },
  };
}
