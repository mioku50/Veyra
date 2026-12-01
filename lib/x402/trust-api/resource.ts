/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from "node:crypto";
import { isAddress } from "viem";
import {
  X402_PROBE_LIMITS,
  acceptPriceAtomic,
  challengeDocsUrl,
  challengeVersion,
  decodePaymentRequiredHeader,
  parseChallengeAccepts,
  readAcceptAmount,
  readChallengeChannels,
  type ChallengeChannels,
  type X402ProbeExpectation,
} from "../../providers/x402-probe.ts";
import { fetchWithSsrfProtection } from "../../seller/ssrf.ts";
import type { VerdictPreflight } from "./preflight.ts";

export type ProbeMethod = "GET" | "POST";

export type TrustApiErrorContext = {
  /** The preflight a refusal about the seller carries; absent on input errors. */
  preflight?: VerdictPreflight;
  resource?: string;
  /** The URL that was requested, when it differs in form from `resource`. */
  probedUrl?: string;
  method?: ProbeMethod;
};

export class TrustApiError extends Error {
  public readonly preflight?: VerdictPreflight;
  public readonly resource?: string;
  public readonly probedUrl?: string;
  public readonly method?: ProbeMethod;

  constructor(
    public readonly code: string,
    public readonly status = 400,
    public readonly detail?: string,
    context: TrustApiErrorContext = {},
  ) {
    super(code);
    this.name = "TrustApiError";
    this.preflight = context.preflight;
    this.resource = context.resource;
    this.probedUrl = context.probedUrl;
    this.method = context.method;
  }
}

/** What the URL parser fetch uses strips from both ends: C0 controls and space. */
const URL_PARSER_EDGES = /^[\u0000- ]+|[\u0000- ]+$/g;

/**
 * Whitespace that String.prototype.trim removes and the URL parser keeps: the
 * Unicode spaces, the line and paragraph separators and the byte order mark.
 * At an end of a resource the URL parser percent-encodes it into the path or
 * query, so "https://seller.example/quote\u00a0" is a request for
 * "/quote%C2%A0", which looks like "/quote" but is another route.
 */
const INVISIBLE_EDGE_SPACE = /^[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$/;

/** Whether a resource, once the URL parser has stripped its ends, still starts or ends with such whitespace. */
export function hasInvisibleEdgeSpace(raw: string): boolean {
  return INVISIBLE_EDGE_SPACE.test(raw.replace(URL_PARSER_EDGES, ""));
}

/**
 * The resource text exactly as given. It is never trimmed in JavaScript: the
 * URL parser strips what fetch strips, so the URL checked is the URL an
 * agent's fetch of the same string requests. Whitespace only trim() would
 * remove is refused instead of being read past.
 */
function resourceText(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "";
  if (!value.replace(URL_PARSER_EDGES, "")) throw new TrustApiError("resource_required");
  if (hasInvisibleEdgeSpace(value)) throw new TrustApiError("resource_not_a_url");
  return value;
}

/**
 * A resource identity that survives catalog churn.
 *
 * The same endpoint gets re-listed with a different catalog id, a trailing
 * slash, or a differently-cased host; all of those are the same place to send
 * money, and evidence about it must accumulate in one bucket. Query strings are
 * kept - they routinely select a different resource - but their order is not
 * meaningful, so they are sorted.
 */
export function normalizeResourceUrl(raw: unknown): string {
  const value = resourceText(raw);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TrustApiError("resource_not_a_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TrustApiError("resource_scheme_unsupported");
  }
  if (url.username || url.password) {
    throw new TrustApiError("resource_credentials_unsupported");
  }
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === "https:" && url.port === "443")
    || (url.protocol === "http:" && url.port === "80")) {
    url.port = "";
  }
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "");
  }
  url.searchParams.sort();
  return url.toString();
}

/**
 * The URL a probe requests: the resource as the caller wrote it, validated as
 * normalizeResourceUrl validates it (http or https, no user:password, the
 * same errors), with the host lowercased and the fragment and default port
 * dropped, but the path and query exactly as given.
 *
 * normalizeResourceUrl is an identity for evidence. It drops a trailing slash
 * and sorts the query, and a probe of that form can reach a different
 * endpoint than the one an agent is about to pay, or none at all when the
 * server redirects between the two forms. The text is parsed as given, never
 * trimmed first (see resourceText).
 */
export function probeTargetUrl(raw: unknown): string {
  normalizeResourceUrl(raw);
  const url = new URL(raw as string);
  url.hash = "";
  return url.href;
}

export function resourceKeyFor(method: ProbeMethod, normalizedUrl: string): string {
  return createHash("sha256").update(`${method} ${normalizedUrl}`).digest("hex");
}

export function parseProbeMethod(raw: unknown): ProbeMethod {
  const value = typeof raw === "string" ? raw.trim().toUpperCase() : "POST";
  if (value !== "GET" && value !== "POST") throw new TrustApiError("method_unsupported");
  return value;
}

function atomicToUsdc(amount: unknown): number | null {
  const raw = String(amount ?? "").trim();
  if (!/^\d{1,30}$/.test(raw)) return null;
  return Number(BigInt(raw)) / 1_000_000;
}

export type ObservedAccept = {
  scheme: string;
  network: string;
  asset: string;
  payTo: string;
  amountAtomic: string;
  priceUsdc: number | null;
  maxTimeoutSeconds: number | null;
  gatewayBatched: boolean;
};

/**
 * A seller-written field, read only when it is text. Anything else reads as
 * "", which no check accepts. String() is never called on a seller value: a
 * list would read as its first entry (["eip155:5042"] as "eip155:5042"), so an
 * accept could be scored on a network the offer census does not count, and an
 * object whose toString is not a function makes String() throw.
 */
export function sellerText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * maxTimeoutSeconds when it is a whole number of seconds above 0 written as a
 * JSON number, else null. An x402 client adds it to the current time
 * (@x402/evm builds validBefore as now + maxTimeoutSeconds). Written as text,
 * the + joins instead of adding, and the window signed is not the one read
 * here. A fraction or an unsafe integer gives no whole second to sign.
 */
export function sellerSeconds(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * Reads one accept. `options.x402Version` is the version its challenge
 * declares: v1 clients sign maxAmountRequired, v2 clients amount. When an
 * accept states both and they differ it is priced at the larger figure, never
 * the smaller (see acceptPriceAtomic); the public preflight blocks it anyway.
 * Takes an options object, so `accepts.map(readAccept)` stays harmless.
 *
 * scheme, network, asset and payTo are read only from strings (see
 * sellerText), so an accept that writes one of them any other way is never
 * scored, and no seller value can make this throw.
 */
export function readAccept(raw: Record<string, unknown>, options?: { x402Version?: number | null }): ObservedAccept {
  const scheme = sellerText(raw.scheme);
  const x402Version = typeof options === "object" && options !== null ? options.x402Version ?? null : null;
  const priced = acceptPriceAtomic(raw, x402Version);
  const stated = readAcceptAmount(raw, x402Version);
  const amountAtomic = priced ?? (stated.readable ? stated.atomic : "");
  const extra = (raw.extra && typeof raw.extra === "object")
    ? raw.extra as Record<string, unknown>
    : {};
  return {
    scheme,
    network: sellerText(raw.network),
    asset: sellerText(raw.asset),
    payTo: sellerText(raw.payTo),
    amountAtomic,
    priceUsdc: priced === null ? null : atomicToUsdc(priced),
    maxTimeoutSeconds: sellerSeconds(raw.maxTimeoutSeconds),
    gatewayBatched: /gateway/i.test(scheme) || /gateway/i.test(sellerText(extra.name)),
  };
}

/** Cheapest accept wins the baseline, matching how a buyer would pick. */
export function selectBaselineAccept(accepts: ObservedAccept[]): ObservedAccept | null {
  const payable = accepts.filter((accept) => accept.priceUsdc !== null && isAddress(accept.payTo));
  if (payable.length === 0) return accepts[0] ?? null;
  return payable.sort((left, right) => (left.priceUsdc ?? 0) - (right.priceUsdc ?? 0))[0];
}

/**
 * One unpaid read of the endpoint's challenge, used only to learn what an
 * endpoint advertises the very first time Veyra sees it. It never sends a
 * payment header, and its result is never recorded as an observation - the
 * scored probe that follows is what becomes evidence.
 */
export async function readX402Challenge(
  resource: string,
  method: ProbeMethod,
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>,
): Promise<{
  accepts: ObservedAccept[];
  httpStatus: number | null;
  docsUrl: string | null;
  /** Both places the challenge can be, read whichever one `accepts` came from. */
  channels: ChallengeChannels | null;
}> {
  const doFetch = fetchImpl
    ?? ((url: string, init: RequestInit) => fetchWithSsrfProtection(url, init, {
      maxTimeoutMs: X402_PROBE_LIMITS.timeoutMs,
      maxResponseSizeBytes: X402_PROBE_LIMITS.maxResponseBytes,
      label: "x402_trust_api_bootstrap",
    }));

  const init: RequestInit = { method, headers: { accept: "application/json" } };
  if (method === "POST") {
    init.body = "{}";
    init.headers = { ...init.headers as Record<string, string>, "content-type": "application/json" };
  }

  let response: Response;
  try {
    response = await doFetch(resource, init);
  } catch {
    return { accepts: [], httpStatus: null, docsUrl: null, channels: null };
  }

  const headerValue = response.headers.get("payment-required");
  /* The body is read even when the header is scored: a v1 client reads it. */
  let body: unknown = null;
  try {
    body = JSON.parse(await response.text());
  } catch {
    body = null;
  }
  try {
    const headerChallenge = decodePaymentRequiredHeader(headerValue);
    const header = parseChallengeAccepts(headerChallenge);
    const parsed = header ?? parseChallengeAccepts(body);
    const challenge: unknown = header ? headerChallenge : body;
    const x402Version = challengeVersion(challenge);
    return {
      accepts: (parsed ?? []).map((raw) => readAccept(raw, { x402Version })),
      httpStatus: response.status,
      docsUrl: challengeDocsUrl(challenge),
      channels: response.status === 402 ? readChallengeChannels(headerValue, body) : null,
    };
  } catch {
    /* Whatever the seller sent broke the reader. That is a challenge that
       cannot be read, a fact about the seller, and never a sign that the
       service is unavailable: a guard in allow mode fails open on that. */
    return {
      accepts: [],
      httpStatus: response.status,
      docsUrl: null,
      channels: response.status === 402
        ? { header: { x402Version: null, accepts: [], unreadable: "the 402 challenge could not be read" }, body: null }
        : null,
    };
  }
}


export type ExpectationBaseline = "catalog" | "veyra_history" | "first_sighting";

/**
 * Builds the yardstick the probe is scored against.
 *
 * What "drift" means depends entirely on this, which is why the baseline is
 * always reported alongside the verdict: drift against Circle's catalog means
 * the seller changed since it was indexed, drift against Veyra's own history
 * means the endpoint changed since we last looked, and on a first sighting
 * there is nothing to drift from and Veyra says so rather than implying safety.
 */
export function expectationFromAccept(input: {
  candidateId: string;
  resource: string;
  method: ProbeMethod;
  accept: ObservedAccept;
  declaresInputSchema?: boolean;
  declaresOutputSchema?: boolean;
  docsUrl?: string | null;
  siwx?: boolean;
}): X402ProbeExpectation {
  const { accept } = input;
  return {
    candidateId: input.candidateId,
    resource: input.resource,
    method: input.method,
    network: accept.network,
    payTo: accept.payTo,
    asset: accept.asset,
    amountAtomic: accept.amountAtomic,
    priceUsdc: accept.priceUsdc ?? 0,
    maxTimeoutSeconds: accept.maxTimeoutSeconds,
    siwx: input.siwx ?? false,
    supportsVanillaX402: !accept.gatewayBatched,
    supportsCircleGateway: accept.gatewayBatched,
    gatewayBatched: accept.gatewayBatched,
    declaresInputSchema: input.declaresInputSchema ?? false,
    declaresOutputSchema: input.declaresOutputSchema ?? false,
    docsUrl: input.docsUrl ?? null,
  };
}
