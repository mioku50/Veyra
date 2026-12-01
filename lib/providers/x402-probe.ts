/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { isAddress } from "viem";
import {
  computeApiQualityMetrics,
  calculateQualityScore,
  getConfidenceLevel,
} from "./api-quality.ts";
import type {
  ApiQualityMetrics,
  ApiQualityObservation,
  ApiQualityScore,
  ErrorCategory,
  HttpStatusClass,
} from "./api-quality-types.ts";
import { fetchWithSsrfProtection } from "../seller/ssrf.ts";

/**
 * Free x402 challenge probe for externally discovered endpoints.
 *
 * A marketplace seller has no Veyra reputation and no Arc proof history, so a
 * statistical score is unavailable on first contact. What *is* available on
 * first contact is deterministic protocol evidence: does the endpoint answer,
 * does it speak x402, and does the challenge it serves match what the catalog
 * advertises. Those are single-observation facts, and they are what this module
 * measures.
 *
 * Statistical reliability (uptime, latency distribution) is delegated to the
 * existing api-quality engine, which honestly reports "Insufficient data" until
 * enough observations accumulate. This module never fabricates that history.
 *
 * The probe NEVER sends a payment header and never settles anything.
 */

export const X402_PROBE_VERSION = "veyra-x402-probe-v1" as const;

export const X402_PROBE_LIMITS = {
  timeoutMs: 8_000,
  maxResponseBytes: 256 * 1024,
  latencyBudgetMs: 2_500,
  latencyFailMs: 8_000,
  maxSaneTimeoutSeconds: 3_600,
  // Circle Gateway batches settlement, so its accepts legitimately publish a
  // week-long authorization window (the same 604900s constant the Veyra x402
  // seller uses). Judging those against the vanilla ceiling would flag every
  // conformant Gateway seller.
  maxSaneGatewayTimeoutSeconds: 604_900,
} as const;

export type X402ProbeSeverity = "critical" | "major" | "minor";

export type X402ProbeCheck = {
  id: string;
  passed: boolean;
  severity: X402ProbeSeverity;
  weight: number;
  detail: string;
};

/** Non-critical weights sum to 100. Critical checks gate the whole score. */
const CHECK_WEIGHTS = {
  payto_address_valid: 15,
  price_matches_catalog: 20,
  settlement_surface_automatable: 15,
  challenge_latency_ok: 15,
  declares_input_schema: 10,
  declares_output_schema: 10,
  timeout_window_sane: 10,
  provider_documented: 5,
} as const;

export type X402ProbeExpectation = {
  candidateId: string;
  resource: string;
  method: "GET" | "POST";
  network: string;
  payTo: string;
  asset: string;
  amountAtomic: string;
  priceUsdc: number;
  maxTimeoutSeconds: number | null;
  siwx: boolean;
  supportsVanillaX402: boolean;
  supportsCircleGateway: boolean;
  gatewayBatched: boolean;
  declaresInputSchema: boolean;
  declaresOutputSchema: boolean;
  docsUrl: string | null;
};

export type ChallengeTransport = "payment_required_header" | "response_body" | "none";

export type X402ProbeResult = {
  probeVersion: typeof X402_PROBE_VERSION;
  candidateId: string;
  resource: string;
  probedAt: string;
  challengeTransport: ChallengeTransport;
  reachable: boolean;
  httpStatus: number | null;
  httpStatusClass: HttpStatusClass;
  respondedWith402: boolean;
  challengeParseable: boolean;
  observedPriceUsdc: number | null;
  /** The challenge asked 0 for the probe's empty request: no price was stated. */
  quotedZero: boolean;
  observedPayTo: string | null;
  catalogDrift: string[];
  latencyMs: number | null;
  checks: X402ProbeCheck[];
  criticalFailure: string | null;
  integrityScore: number;
  errorCategory: ErrorCategory;
  observation: ApiQualityObservation;
  /** Schemas the live challenge published, which the catalog entry may omit. */
  publishedInputSchema: Record<string, unknown> | null;
  publishedOutputSchema: Record<string, unknown> | null;
};

export type X402ProbeEvidence = {
  probes: X402ProbeResult[];
  integrityScore: number;
  metrics: ApiQualityMetrics;
  qualityScore: ApiQualityScore;
  statisticalEvidenceAvailable: boolean;
};

function statusClass(status: number | null): HttpStatusClass {
  if (status === null) return "network_error";
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500) return "5xx";
  return "network_error";
}

function atomicToUsdc(amount: unknown): number | null {
  const raw = String(amount ?? "").trim();
  if (!/^\d{1,30}$/.test(raw)) return null;
  return Number(BigInt(raw)) / 1_000_000;
}

function latencyScore(latencyMs: number | null): number {
  if (latencyMs === null) return 0;
  if (latencyMs <= X402_PROBE_LIMITS.latencyBudgetMs) return 1;
  if (latencyMs >= X402_PROBE_LIMITS.latencyFailMs) return 0;
  const span = X402_PROBE_LIMITS.latencyFailMs - X402_PROBE_LIMITS.latencyBudgetMs;
  return Math.max(0, 1 - (latencyMs - X402_PROBE_LIMITS.latencyBudgetMs) / span);
}

/**
 * Decodes the `payment-required` response header.
 *
 * This is where real x402 v2 servers put the challenge: base64-encoded JSON in
 * the header, with an empty `{}` body. A probe that only reads the body sees a
 * conformant seller as unparseable, so the header is tried first.
 */
export function decodePaymentRequiredHeader(value: string | null): unknown {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  for (const candidate of [trimmed, trimmed.replace(/-/g, "+").replace(/_/g, "/")]) {
    try {
      const decoded = Buffer.from(candidate, "base64").toString("utf8");
      if (!decoded.trim().startsWith("{")) continue;
      return JSON.parse(decoded);
    } catch {
      // fall through to the next decoding attempt
    }
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * Extracts the accepts array from a 402 challenge body, tolerating both the
 * bare `{accepts: []}` form and the wrapped `{x402Version, accepts: []}` form.
 */
export function parseChallengeAccepts(body: unknown): Array<Record<string, unknown>> | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const accepts = Array.isArray(value.accepts)
    ? value.accepts
    : Array.isArray((value.paymentRequirements as unknown))
      ? value.paymentRequirements as unknown[]
      : null;
  if (!accepts) return null;
  return accepts.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object");
}

/** The x402Version a challenge declares, or null. */
export function challengeVersion(challenge: unknown): number | null {
  const raw = asObject(challenge)?.x402Version;
  const value = typeof raw === "number"
    ? raw
    : typeof raw === "string" && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
  return Number.isSafeInteger(value) ? value : null;
}

/** One place a 402 carries its challenge. */
export type ChallengeChannel = {
  x402Version: number | null;
  /**
   * x402Version only when it is written as a JSON number, as an @x402/core
   * client compares it (===): "2" written as text is not version 2 to it.
   */
  writtenVersion?: number | null;
  /** Every object listed under `accepts` or `paymentRequirements`; empty when it lists none. */
  accepts: Array<Record<string, unknown>>;
  /** Set when the channel is there but cannot be read as a challenge. */
  unreadable?: string;
};

export type ChallengeChannels = {
  /** The PAYMENT-REQUIRED header (x402 v2); null when absent or blank. */
  header: ChallengeChannel | null;
  /** The body (x402 v1); null when it is not a JSON object. */
  body: ChallengeChannel | null;
};

function channelOf(challenge: unknown, label: string): ChallengeChannel {
  const value = asObject(challenge);
  if (!value) return { x402Version: null, writtenVersion: null, accepts: [], unreadable: `the ${label} is not an x402 challenge` };
  const writtenVersion = typeof value.x402Version === "number" ? value.x402Version : null;
  const lists = [value.accepts, value.paymentRequirements];
  /* An object a lenient client could still index into as if it were the list. */
  if (lists.some((list) => list !== null && typeof list === "object" && !Array.isArray(list))) {
    return {
      x402Version: challengeVersion(value),
      writtenVersion,
      accepts: [],
      unreadable: `the ${label} lists its accepts as an object instead of an array`,
    };
  }
  return {
    x402Version: challengeVersion(value),
    writtenVersion,
    accepts: lists.flatMap((list) => Array.isArray(list) ? list : [])
      .filter((item): item is Record<string, unknown> => asObject(item) !== null),
  };
}

/**
 * Both places a 402 can carry its challenge, whichever one a probe scores: an
 * x402 v2 client reads the PAYMENT-REQUIRED header and a v1 client the body,
 * so every offer a buyer could be asked to sign is in one or the other.
 */
export function readChallengeChannels(paymentRequiredHeader: string | null, body: unknown): ChallengeChannels {
  const header = paymentRequiredHeader !== null && paymentRequiredHeader.trim() !== ""
    ? channelOf(decodePaymentRequiredHeader(paymentRequiredHeader), "PAYMENT-REQUIRED header")
    : null;
  return { header, body: asObject(body) ? channelOf(body, "body") : null };
}

/**
 * A seller-written amount, quoted only when it is written like a number. Any
 * other text is described, not repeated, because answers reach agents' context.
 */
function quotableAmount(value: string): string {
  return /^[+-]?(0[xob])?[0-9a-f_.+-]{1,32}$/i.test(value) ? value : "(text that is not a number)";
}

/** What one amount field states: a plain decimal figure, a figure written some other way, or nothing usable. */
function statedAmount(value: unknown): { atomic: string; decimal: boolean } | { unreadable: string } | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0
      ? { atomic: String(value), decimal: true }
      : { atomic: String(value), decimal: false };
  }
  if (typeof value !== "string") {
    return { unreadable: `is ${Array.isArray(value) ? "a list" : typeof value === "object" ? "an object" : `a ${typeof value}`}` };
  }
  const trimmed = value.trim();
  if (trimmed === "") return { unreadable: "is empty" };
  return /^\d+$/.test(trimmed)
    ? { atomic: BigInt(trimmed).toString(), decimal: true }
    : { atomic: trimmed, decimal: false };
}

/** The amount an accept states, read the way x402 clients sign it. */
export type AcceptAmount =
  /** `atomic` is normalised when `decimal`, and kept as written otherwise. */
  | { readable: true; atomic: string; decimal: boolean }
  /** `largest` is the larger of two disagreeing plain decimal figures, else null. */
  | { readable: false; reason: string; largest: string | null };

/**
 * x402 v2 clients sign `amount`; v1 clients sign `maxAmountRequired`. An accept
 * that states both must state one figure: when they differ, what a buyer signs
 * depends on which client reads it, so the accept is unreadable. For
 * x402Version 1, maxAmountRequired is read first.
 */
export function readAcceptAmount(accept: Record<string, unknown>, x402Version?: number | null): AcceptAmount {
  const fields = x402Version === 1
    ? ["maxAmountRequired", "amount"] as const
    : ["amount", "maxAmountRequired"] as const;
  const stated = fields.flatMap((field) => {
    const read = statedAmount(accept[field]);
    return read ? [{ field, read }] : [];
  });
  if (stated.length === 0) return { readable: false, reason: "states no amount", largest: null };
  for (const { field, read } of stated) {
    if ("unreadable" in read) return { readable: false, reason: `${field} ${read.unreadable}`, largest: null };
  }
  const figures = stated.map(({ field, read }) => ({ field, ...(read as { atomic: string; decimal: boolean }) }));
  const [first, second] = figures;
  if (second && second.atomic !== first.atomic) {
    const largest = first.decimal && second.decimal
      ? (BigInt(first.atomic) >= BigInt(second.atomic) ? first.atomic : second.atomic)
      : null;
    return {
      readable: false,
      reason: `${first.field} ${quotableAmount(first.atomic)} and ${second.field} ${quotableAmount(second.atomic)} differ`,
      largest,
    };
  }
  return { readable: true, atomic: first.atomic, decimal: first.decimal };
}

/**
 * The atomic figure to price an accept at, or null when no plain decimal
 * figure can be read. When amount and maxAmountRequired disagree this is the
 * larger one, never the smaller; such an accept is still unreadable, and the
 * public preflight blocks it (see readAcceptAmount).
 */
export function acceptPriceAtomic(accept: Record<string, unknown>, x402Version?: number | null): string | null {
  const read = readAcceptAmount(accept, x402Version);
  if (read.readable) return read.decimal ? read.atomic : null;
  return read.largest;
}

function normalisedAtomic(amount: unknown): string {
  const trimmed = String(amount ?? "").trim();
  return /^\d+$/.test(trimmed) ? BigInt(trimmed).toString() : trimmed;
}

/**
 * The request and response schemas a seller publishes inside its own challenge.
 *
 * x402 carries them under `accepts[].outputSchema`, which despite the name
 * describes both directions: `.input` the request, `.output` the response. For
 * some sellers this is the *only* place they appear — np.orthogonal.com/serper
 * declares `required: ["q"]` here while its Circle catalog entry has no `input`
 * field at all. Reading only the catalog is what made Veyra post `{"query":...}`
 * and collect an HTTP 400 saying `Required parameter(s) not provided: q`.
 */
export function challengeSchemas(accepts: Array<Record<string, unknown>> | null): {
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
} {
  let input: Record<string, unknown> | null = null;
  let output: Record<string, unknown> | null = null;
  for (const accept of accepts ?? []) {
    const published = asObject(accept.outputSchema);
    if (!published) continue;
    // A body schema for POST, query parameters for GET, or the bare schema.
    const request = asObject(published.input);
    input ??= usableSchema(request?.body)
      ?? usableSchema(request?.queryParams)
      ?? usableSchema(published.input);
    const response = asObject(published.output);
    output ??= usableSchema(response?.body) ?? usableSchema(published.output);
  }
  return { input, output };
}

/**
 * Documentation the endpoint points at from its own challenge.
 *
 * `provider_documented` read a field only Circle's catalog fills, so an
 * endpoint probed directly could never pass it however well documented it was.
 */
export function challengeDocsUrl(challenge: unknown): string | null {
  const descriptor = asObject(asObject(challenge)?.resource);
  const url = descriptor?.docsUrl;
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    // Only somewhere a reader could actually go.
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * A seller-written field, read only when it is text; anything else reads as
 * "". String() on a seller value can throw (an object whose toString is not a
 * function) or read a list as its first entry.
 */
function sellerText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A schema is only usable if it actually names fields; `{}` promises nothing
 *  and must not be mistaken for a published contract. */
function usableSchema(value: unknown): Record<string, unknown> | null {
  const schema = asObject(value);
  const properties = schema ? asObject(schema.properties) : null;
  return properties && Object.keys(properties).length > 0 ? schema : null;
}

/**
 * A challenge that asks for nothing states no price.
 *
 * A seller that prices each request answers the probe's empty request with an
 * amount of 0, because there is nothing in it to charge for: Exa's /contents
 * charges per page, and a request naming no pages costs 0. Read as a price,
 * every probe of it since 15 September recorded a change from the catalogued
 * 0.001 USDC, and that drift is disqualifying, so `select` denied the endpoint
 * outright and `history` sold it as free with no valid responses.
 */
export function isZeroQuote(amount: unknown): boolean {
  return /^0+$/.test(String(amount ?? "").trim());
}

/**
 * Compares a live challenge against the catalog entry. Any mismatch on money
 * fields is catalog drift - the seller changed price or payee since indexing,
 * which is exactly the condition an agent must not pay through blindly.
 */
export function compareChallengeToCatalog(
  accepts: Array<Record<string, unknown>>,
  expected: X402ProbeExpectation,
  x402Version?: number | null,
): { matched: Record<string, unknown> | null; drift: string[] } {
  const sameNetwork = accepts.filter((accept) =>
    sellerText(accept.network).toLowerCase() === expected.network.toLowerCase());
  if (sameNetwork.length === 0) {
    return { matched: null, drift: ["network_absent_from_challenge"] };
  }
  const byPayTo = sameNetwork.find((accept) =>
    sellerText(accept.payTo).toLowerCase() === expected.payTo.toLowerCase());
  const drift: string[] = [];
  const candidate = byPayTo ?? sameNetwork[0];
  if (!byPayTo) drift.push("payto_changed");
  if (sellerText(candidate.asset).toLowerCase() !== expected.asset.toLowerCase()) {
    drift.push("asset_changed");
  }
  /* An amount that cannot be read compares as "", which is drift. */
  const amount = acceptPriceAtomic(candidate, x402Version) ?? "";
  // Only two stated prices can disagree; see isZeroQuote.
  if (amount !== normalisedAtomic(expected.amountAtomic) && !isZeroQuote(amount) && !isZeroQuote(expected.amountAtomic)) {
    drift.push("price_changed");
  }
  return { matched: candidate, drift };
}

export async function probeX402Resource(
  expected: X402ProbeExpectation,
  options: {
    fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
    now?: Date;
    timeoutMs?: number;
    filterAccepts?: (accepts: Record<string, unknown>[]) => Record<string, unknown>[];
    /** Called on a 402 with both challenge channels, not only the one that is scored. */
    observeChannels?: (channels: ChallengeChannels) => void;
  } = {},
): Promise<X402ProbeResult> {
  const startedAtDate = options.now ?? new Date();
  const startedAt = startedAtDate.toISOString();
  const startMs = Date.now();
  // Wall-clock time can step backwards (NTP correction, VM clock sync), which
  // would yield a negative latency and a meaningless score. Measure elapsed
  // time on the monotonic clock instead.
  const startTick = performance.now();
  const elapsedMs = () => Math.max(0, Math.round(performance.now() - startTick));

  let status: number | null = null;
  let latencyMs: number | null = null;
  let bodyText: string | null = null;
  let paymentRequiredHeader: string | null = null;
  let errorCategory: ErrorCategory = "none";

  const doFetch = options.fetchImpl
    ?? ((url: string, init: RequestInit) => fetchWithSsrfProtection(url, init, {
      maxTimeoutMs: options.timeoutMs ?? X402_PROBE_LIMITS.timeoutMs,
      maxResponseSizeBytes: X402_PROBE_LIMITS.maxResponseBytes,
      label: "x402_discovery_probe",
    }));

  try {
    const init: RequestInit = {
      method: expected.method,
      headers: {
        accept: "application/json",
        // No X-PAYMENT header: this probe reads the challenge and stops there.
      },
    };
    if (expected.method === "POST") {
      init.body = "{}";
      init.headers = { ...init.headers as Record<string, string>, "content-type": "application/json" };
    }
    const response = await doFetch(expected.resource, init);
    latencyMs = elapsedMs();
    status = response.status;
    paymentRequiredHeader = response.headers.get("payment-required");
    bodyText = await response.text();
  } catch (error) {
    latencyMs = elapsedMs();
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    errorCategory = message.includes("timed out") || message.includes("timeout")
      ? "timeout"
      : "network";
  }

  const reachable = status !== null;
  const respondedWith402 = status === 402;
  let parsedBody: unknown = null;
  if (bodyText) {
    try { parsedBody = JSON.parse(bodyText); } catch { parsedBody = null; }
  }
  // Header first: that is where conformant x402 v2 servers put the challenge.
  const rawHeaderChallenge = respondedWith402
    ? decodePaymentRequiredHeader(paymentRequiredHeader)
    : null;
  const headerChallenge = parseChallengeAccepts(rawHeaderChallenge);
  const bodyChallenge = respondedWith402 && !headerChallenge
    ? parseChallengeAccepts(parsedBody)
    : null;
  /* Only one channel is scored, but a client may read the other one. */
  if (respondedWith402) options.observeChannels?.(readChallengeChannels(paymentRequiredHeader, parsedBody));
  const scoredVersion = challengeVersion(headerChallenge ? rawHeaderChallenge : parsedBody);
  const parsedAccepts = headerChallenge ?? bodyChallenge;
  const accepts = parsedAccepts && options.filterAccepts
    ? options.filterAccepts(parsedAccepts)
    : parsedAccepts;
  const challengeTransport: ChallengeTransport = headerChallenge
    ? "payment_required_header"
    : bodyChallenge
      ? "response_body"
      : "none";
  const challengeParseable = Array.isArray(accepts) && accepts.length > 0;
  /* Read from the challenge the probe already holds. A seller that publishes
     its schema here is documented, whatever the catalog happens to carry. */
  const published = challengeSchemas(accepts);
  const comparison = challengeParseable
    ? compareChallengeToCatalog(accepts!, expected, scoredVersion)
    : { matched: null, drift: [] as string[] };
  /* Read from what the endpoint is advertising right now, not from the
     yardstick. The baseline exists to detect drift in *money* — payee and
     price — and a verdict built on Veyra's own history carried no timeout and
     no batching flag at all, so `timeout_window_sane` failed for every endpoint
     Veyra had ever seen before, Gateway endpoints most of all: their week-long
     window was being judged against the one-hour vanilla ceiling. Observing an
     endpoint more should not make its score worse. */
  const liveAccept = asObject(comparison.matched) ?? asObject(accepts?.[0]);
  const observedTimeout = typeof liveAccept?.maxTimeoutSeconds === "number"
    ? liveAccept.maxTimeoutSeconds
    : null;
  const observedBatched = sellerText(asObject(liveAccept?.extra)?.name) === "GatewayWalletBatched";
  const observedDocsUrl = challengeDocsUrl(rawHeaderChallenge) ?? challengeDocsUrl(parsedBody);

  /* Never the smaller of two figures an accept states: see acceptPriceAtomic. */
  const matchedAmount = comparison.matched ? acceptPriceAtomic(comparison.matched, scoredVersion) : null;
  const observedPriceUsdc = matchedAmount !== null ? atomicToUsdc(matchedAmount) : null;
  /* Kept as the 0 the seller quoted, so a verdict can still compare payees
     against it, but never counted as a price. */
  const quotedZero = matchedAmount !== null && isZeroQuote(matchedAmount);
  const observedPayTo = comparison.matched ? sellerText(comparison.matched.payTo) || null : null;

  const checks: X402ProbeCheck[] = [];
  const critical = (id: string, passed: boolean, detail: string) => {
    checks.push({ id, passed, severity: "critical", weight: 0, detail });
    return passed;
  };
  const scored = (
    id: keyof typeof CHECK_WEIGHTS,
    passed: boolean,
    detail: string,
    severity: X402ProbeSeverity = "major",
  ) => {
    checks.push({ id, passed, severity, weight: CHECK_WEIGHTS[id], detail });
    return passed;
  };

  critical("endpoint_reachable", reachable, reachable
    ? `Endpoint answered with HTTP ${status}.`
    : `Endpoint did not answer (${errorCategory}).`);
  critical("x402_challenge_returned", respondedWith402, respondedWith402
    ? "Endpoint returned an HTTP 402 payment challenge."
    : `Expected HTTP 402, observed ${status ?? "no response"}.`);
  critical("challenge_parseable", challengeParseable, challengeParseable
    ? `Challenge published ${accepts!.length} payment option(s).`
    : "Challenge body could not be parsed into an accepts[] array.");
  critical("accepts_matches_catalog", challengeParseable && comparison.drift.length === 0,
    comparison.drift.length === 0
      ? "Live challenge matches the catalog network, asset, payee and price."
      : `Catalog drift detected: ${comparison.drift.join(", ")}.`);
  critical("automatable_without_siwx", !expected.siwx, expected.siwx
    ? "Endpoint requires Sign-in-With-X browser auth and cannot be paid programmatically."
    : "No interactive sign-in required.");

  scored("payto_address_valid", isAddress(expected.payTo),
    isAddress(expected.payTo)
      ? "Payee is a well-formed EVM address."
      : "Payee address is malformed.");
  scored("price_matches_catalog",
    observedPriceUsdc !== null && (quotedZero || Math.abs(observedPriceUsdc - expected.priceUsdc) < 1e-9),
    observedPriceUsdc === null
      ? "Live price could not be read from the challenge."
      : quotedZero && expected.priceUsdc > 0
        ? `The challenge asks 0 USDC for a request with no input: the endpoint prices each request, and the catalog lists ${expected.priceUsdc} USDC.`
        : `Live price ${observedPriceUsdc} USDC vs catalog ${expected.priceUsdc} USDC.`);
  scored("settlement_surface_automatable",
    expected.supportsVanillaX402 || expected.supportsCircleGateway,
    `vanilla=${expected.supportsVanillaX402} gateway=${expected.supportsCircleGateway}`);
  scored("challenge_latency_ok", latencyScore(latencyMs) >= 1,
    latencyMs === null
      ? "No latency measurement available."
      : `Challenge handshake took ${latencyMs}ms (budget ${X402_PROBE_LIMITS.latencyBudgetMs}ms).`,
    "minor");
  const inputSchemaPublished = expected.declaresInputSchema || published.input !== null;
  scored("declares_input_schema", inputSchemaPublished,
    expected.declaresInputSchema
      ? "Provider publishes an input schema."
      : published.input !== null
        ? "Provider publishes an input schema in its 402 challenge."
        : "No input schema published - request shape must be guessed.",
    "minor");
  const outputSchemaPublished = expected.declaresOutputSchema || published.output !== null;
  scored("declares_output_schema", outputSchemaPublished,
    expected.declaresOutputSchema
      ? "Provider publishes an output schema."
      : published.output !== null
        ? "Provider publishes an output schema in its 402 challenge."
        : "No output schema published - the response cannot be validated after payment.",
    "minor");
  const timeoutCeiling = expected.gatewayBatched || observedBatched
    ? X402_PROBE_LIMITS.maxSaneGatewayTimeoutSeconds
    : X402_PROBE_LIMITS.maxSaneTimeoutSeconds;
  const timeoutWindow = observedTimeout ?? expected.maxTimeoutSeconds;
  scored("timeout_window_sane",
    timeoutWindow !== null && timeoutWindow > 0 && timeoutWindow <= timeoutCeiling,
    `maxTimeoutSeconds=${timeoutWindow ?? "absent"} ceiling=${timeoutCeiling}`,
    "minor");
  const docsUrl = expected.docsUrl ?? observedDocsUrl;
  scored("provider_documented", Boolean(docsUrl),
    docsUrl ? `Docs at ${docsUrl}.` : "No documentation URL published.",
    "minor");

  const criticalFailure = checks.find((check) => check.severity === "critical" && !check.passed)?.id
    ?? null;
  const earned = checks
    .filter((check) => check.severity !== "critical")
    .reduce((sum, check) => {
      if (check.id === "challenge_latency_ok") return sum + check.weight * latencyScore(latencyMs);
      return sum + (check.passed ? check.weight : 0);
    }, 0);
  const integrityScore = criticalFailure ? 0 : Math.round(earned);

  if (errorCategory === "none" && !respondedWith402) errorCategory = "invalid_response";
  if (errorCategory === "none" && !challengeParseable) errorCategory = "invalid_response";

  const observation: ApiQualityObservation = {
    observationId: `x402probe_${expected.candidateId}_${startMs}`,
    serviceId: expected.candidateId,
    sellerPublicId: null,
    startedAt,
    completedAt: new Date(startMs + (latencyMs ?? 0)).toISOString(),
    quotedPriceUsdc: quotedZero ? null : observedPriceUsdc,
    paidAmountUsdc: null,
    latencyMs,
    httpStatusClass: respondedWith402 ? "4xx" : statusClass(status),
    endpointReached: reachable,
    responseSchemaValid: challengeParseable ? comparison.drift.length === 0 : false,
    responseWithinSizeLimit: true,
    paymentRequired: respondedWith402,
    paymentAuthorized: null,
    paymentSettled: null,
    executionCompleted: false,
    arcProofVerified: false,
    errorCategory,
    source: "x402_discovery_probe",
    createdAt: startedAt,
  };

  return {
    probeVersion: X402_PROBE_VERSION,
    candidateId: expected.candidateId,
    resource: expected.resource,
    probedAt: startedAt,
    challengeTransport,
    reachable,
    httpStatus: status,
    httpStatusClass: statusClass(status),
    respondedWith402,
    challengeParseable,
    observedPriceUsdc,
    quotedZero,
    observedPayTo,
    catalogDrift: comparison.drift,
    latencyMs,
    checks,
    criticalFailure,
    integrityScore,
    errorCategory,
    observation,
    publishedInputSchema: published.input,
    publishedOutputSchema: published.output,
  };
}

/**
 * Folds one or more probes into evidence. Deterministic integrity is averaged;
 * statistical quality is delegated to api-quality, which returns
 * "Insufficient data" until it has enough observations to justify a number.
 */
export function buildX402ProbeEvidence(probes: X402ProbeResult[]): X402ProbeEvidence {
  const observations = probes.map((probe) => probe.observation);
  const metrics = computeApiQualityMetrics(observations);
  const qualityScore = calculateQualityScore(metrics, observations);
  const integrityScore = probes.length === 0
    ? 0
    : Math.round(probes.reduce((sum, probe) => sum + probe.integrityScore, 0) / probes.length);
  return {
    probes,
    integrityScore,
    metrics,
    qualityScore: { ...qualityScore, confidenceLevel: getConfidenceLevel(observations) },
    statisticalEvidenceAvailable: qualityScore.hasSufficientData,
  };
}
