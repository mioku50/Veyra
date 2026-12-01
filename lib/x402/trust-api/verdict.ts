/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes } from "node:crypto";
import { getByoaClient } from "../../byoa/service.ts";
import { ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../../wallet/arc.ts";
import {
  asRefusalPreflight,
  buildRefusalPreflight,
  buildVerdictPreflight,
  type PreflightOffer,
  type PreflightRefState,
  type VerdictPreflight,
} from "./preflight.ts";
import {
  arcOffersIn,
  clientChallenge,
  describeOtherAccept,
  isEvaluatedOffer,
  readPublicArcChallenge,
  scorableArcOffers,
} from "./public-probe.ts";
import { getAddress, isAddress, zeroAddress, type Hex } from "viem";
import { BRAND } from "../../brand.ts";
import { hashCanonical } from "../../counterparty-selection/canonical.ts";
import {
  buildMarketplaceTrustDecision,
  marketplaceEvidenceCoverage,
  MARKETPLACE_EVIDENCE_DIMENSIONS,
} from "../../counterparty-selection/marketplace.ts";
import type { MarketplaceCandidate } from "../../counterparty-selection/marketplace-source.ts";
import {
  buildX402ProbeEvidence,
  probeX402Resource,
  X402_PROBE_LIMITS,
  X402_PROBE_VERSION,
  type ChallengeChannels,
} from "../../providers/x402-probe.ts";
import { fetchWithSsrfProtection } from "../../seller/ssrf.ts";
import type { TrustDecision } from "../../trust-gate/types.ts";
import { TRUST_DECISION_EXPIRY_SECONDS, TRUST_POLICY_VERSION } from "../../trust-gate/types.ts";
import {
  buildEvidenceWithHistory,
  ENDPOINT_HISTORY_LIMIT,
  loadEndpointObservations,
  PUBLIC_VERDICT_CANDIDATE_PREFIX,
  recordEndpointObservation,
  summariseEndpointHistory,
  type EndpointChangeEvent,
} from "./observations.ts";
import {
  expectationFromAccept,
  normalizeResourceUrl,
  parseProbeMethod,
  probeTargetUrl,
  readAccept,
  readX402Challenge,
  resourceKeyFor,
  selectBaselineAccept,
  TrustApiError,
  type ExpectationBaseline,
  type ObservedAccept,
  type ProbeMethod,
} from "./resource.ts";

export const TRUST_API_VERDICT_VERSION = "veyra-trust-api-verdict-v1" as const;
export const TRUST_API_VERDICT_TTL_SECONDS = 300;

/** The same ceiling the browser purchase path enforces. A verdict is advice
 *  about a payment; advice about a life-changing payment is a different
 *  product with different duties. */
export const TRUST_API_MAX_BUDGET_USDC = 5;

/**
 * One deadline for every request the public verdict sends the seller, DNS
 * included, counted from the start of the verdict. Each read is also capped
 * at X402_PROBE_LIMITS.timeoutMs, but a verdict makes two reads, so without
 * this a seller answering each one just inside that cap holds the verdict for
 * twice as long. The deadline must stay well below veyra-trust-guard's default
 * verdictTimeoutMs (20 s): a guard that gives up first reports Veyra as
 * unavailable, and in allow mode returns the raw 402. Past the deadline the
 * seller counts as not answering, which is a 502 endpoint_unreachable refusal
 * with a block preflight.
 */
export const PUBLIC_VERDICT_DEADLINE_MS = 10_000;

type SellerFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Seller requests that share `deadline`: each one is passed the signal and
 *  also raced against it, so a DNS lookup cannot outlast it either. */
function sellerFetchWithin(deadline: AbortSignal, fetchImpl?: SellerFetch): SellerFetch {
  const send: SellerFetch = fetchImpl ?? ((url, init) => fetchWithSsrfProtection(url, init, {
    maxTimeoutMs: X402_PROBE_LIMITS.timeoutMs,
    maxResponseSizeBytes: X402_PROBE_LIMITS.maxResponseBytes,
    label: "x402_trust_api_verdict",
  }));
  return async (url, init) => {
    if (deadline.aborted) throw deadline.reason;
    let stop: (() => void) | undefined;
    const expired = new Promise<never>((_, reject) => {
      const onAbort = () => reject(deadline.reason);
      deadline.addEventListener("abort", onAbort, { once: true });
      stop = () => deadline.removeEventListener("abort", onAbort);
    });
    const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    try {
      return await Promise.race([send(url, { ...init, signal }), expired]);
    } finally {
      stop?.();
    }
  };
}

export type TrustApiAlert = {
  code:
    | "pay_to_changed"
    | "price_changed"
    | "catalog_drift"
    | "first_sighting"
    | "endpoint_unreachable"
    | "no_challenge"
    | "price_not_quoted";
  severity: "critical" | "warning" | "info";
  detail: string;
};

export type TrustApiVerdict = {
  verdictVersion: typeof TRUST_API_VERDICT_VERSION;
  probeVersion: typeof X402_PROBE_VERSION;
  policyVersion: string;
  resource: string;
  /** The URL that was requested: the resource as given, trailing slash and query kept. */
  probedUrl: string;
  resourceKey: string;
  method: ProbeMethod;
  baseline: ExpectationBaseline;
  decision: TrustDecision["decision"];
  /** Whether Veyra would let this payment proceed at the requested budget. */
  granted: boolean;
  payTo: string | null;
  network: string | null;
  priceUsdc: number | null;
  maxExposureUsdc: number;
  postCallVerificationRequired: boolean;
  probe: {
    reachable: boolean;
    respondedWith402: boolean;
    challengeParseable: boolean;
    httpStatus: number | null;
    latencyMs: number | null;
    integrityScore: number;
    catalogDrift: string[];
    criticalFailure: string | null;
    failedChecks: string[];
  };
  evidence: {
    coverage: number;
    observedDimensions: string[];
    missingDimensions: string[];
    statisticalEvidenceAvailable: boolean;
    observations: number;
  };
  alerts: TrustApiAlert[];
  preflight: VerdictPreflight;
  reasons: string[];
  explanation: string;
  evidenceHash: Hex;
  issuedAt: string;
  expiresAt: string;
  /** Not serialised to callers: the input a clearance would be signed over. */
  trustDecision: TrustDecision;
};

/** A candidate shaped from what the endpoint itself published, for the paths
 *  where the caller names a resource instead of picking one out of a catalog. */
function candidateFromAccept(input: {
  resource: string;
  method: ProbeMethod;
  accept: ObservedAccept;
  capability: string;
}): MarketplaceCandidate {
  const origin = new URL(input.resource).origin;
  const catalogHash = hashCanonical({
    resource: input.resource,
    method: input.method,
    accepts: [{
      network: input.accept.network,
      asset: input.accept.asset.toLowerCase(),
      payTo: input.accept.payTo.toLowerCase(),
      amountAtomic: input.accept.amountAtomic,
      scheme: input.accept.scheme,
    }],
    siwx: false,
  });
  return {
    candidateId: `direct:${resourceKeyFor(input.method, input.resource).slice(0, 16)}`,
    resource: input.resource,
    origin,
    method: input.method,
    provider: { name: origin, docsUrl: null, contact: null },
    description: null,
    mimeType: null,
    declaresInputSchema: false,
    declaresOutputSchema: false,
    outputSchema: null,
    siwx: false,
    supportsVanillaX402: !input.accept.gatewayBatched,
    supportsCircleGateway: input.accept.gatewayBatched,
    accepts: [{ ...input.accept, priceUsdc: input.accept.priceUsdc ?? 0 }],
    selectedAccept: { ...input.accept, priceUsdc: input.accept.priceUsdc ?? 0 },
    priceUsdc: input.accept.priceUsdc ?? 0,
    lastUpdated: null,
    capabilities: [input.capability],
    capabilityMatch: "exact",
    catalogHash,
  } as unknown as MarketplaceCandidate;
}

function alertsFrom(input: {
  baseline: ExpectationBaseline;
  reachable: boolean;
  challengeParseable: boolean;
  drift: string[];
  changes: EndpointChangeEvent[];
  liveAccept: ObservedAccept | null;
  lastPayTo: string | null;
  /** Where lastPayTo came from, for the alert's wording. */
  lastPayToFrom?: "saved_check" | "observation";
  quotedZero: boolean;
}): TrustApiAlert[] {
  const alerts: TrustApiAlert[] = [];

  if (!input.reachable) {
    alerts.push({
      code: "endpoint_unreachable",
      severity: "critical",
      detail: "The endpoint did not answer at all. Nothing can be verified about it right now.",
    });
    return alerts;
  }
  if (!input.challengeParseable) {
    alerts.push({
      code: "no_challenge",
      severity: "critical",
      detail: "The endpoint answered but published no readable x402 payment challenge.",
    });
  }

  // The alert the whole evidence base exists to make possible: this endpoint is
  // asking to be paid somewhere other than where it used to.
  const livePayTo = input.liveAccept?.payTo?.toLowerCase() ?? null;
  if (input.lastPayTo && livePayTo && livePayTo !== input.lastPayTo) {
    alerts.push({
      code: "pay_to_changed",
      severity: "critical",
      detail: input.lastPayToFrom === "saved_check"
        ? `The payee changed since ${BRAND.name}'s last saved check of this endpoint: ${input.lastPayTo} → ${livePayTo}.`
        : `The payee changed since ${BRAND.name} last observed this endpoint: ${input.lastPayTo} → ${livePayTo}.`,
    });
  }

  const priceChange = input.changes.find((change) => change.field === "price_usdc");
  if (priceChange) {
    alerts.push({
      code: "price_changed",
      severity: "warning",
      detail: `Price moved from ${priceChange.from} to ${priceChange.to} USDC on ${priceChange.observedAt}.`,
    });
  }

  /* The price in this verdict is then the 0 the seller asked for nothing, and
     the real one is in the challenge for the real request. See isZeroQuote. */
  if (input.quotedZero) {
    alerts.push({
      code: "price_not_quoted",
      severity: "info",
      detail: "The endpoint asks 0 USDC for a request with no input: it prices each request. The price of a real request is in the challenge that request receives.",
    });
  }

  for (const drift of input.drift) {
    alerts.push({
      code: "catalog_drift",
      severity: "warning",
      detail: `Live challenge disagrees with its baseline: ${drift.replace(/_/g, " ")}.`,
    });
  }

  if (input.baseline === "first_sighting") {
    alerts.push({
      code: "first_sighting",
      severity: "info",
      detail: `${BRAND.name} has never observed this endpoint before. There is no history to compare against, and this verdict says so rather than implying safety.`,
    });
  }
  return alerts;
}

/** Legacy injection shape: payees only, absent when null. */
export type ArcIndexReference = {
  catalogPayTo?: string | null;
  lastCheckPayTo?: string | null;
  lastCheckPriceUsdc?: number | null;
};

/** The payee references a public Arc preflight compares the live offer with. */
export type ArcIndexReferences = { catalog: PreflightRefState; lastCheck: PreflightRefState };

const REFERENCE_TIMEOUT_MS = 3_000;

function referencesFromLegacy(reference: ArcIndexReference): ArcIndexReferences {
  const payee = (value: string | null | undefined) =>
    typeof value === "string" && isAddress(value) ? value.toLowerCase() : null;
  const catalogPayTo = payee(reference.catalogPayTo);
  const lastCheckPayTo = payee(reference.lastCheckPayTo);
  return {
    catalog: catalogPayTo
      ? { status: "found", payTo: catalogPayTo, source: "arc_offer_index" }
      : { status: "absent", source: "arc_offer_index" },
    lastCheck: lastCheckPayTo
      ? { status: "found", payTo: lastCheckPayTo, priceUsdc: reference.lastCheckPriceUsdc ?? null, source: "arc_offer_checks" }
      : { status: "absent", source: "arc_offer_checks" },
  };
}

function withTimeout<T>(promise: PromiseLike<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), REFERENCE_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Reads the payee references from Veyra's own catalogue crawl and its own
 * scheduled checks, and from nothing else. A lookup that fails is reported as
 * unavailable, never as agreement.
 *
 * x402_endpoint_observations is never a reference: every row there was written
 * because a caller asked (see PUBLIC_VERDICT_CANDIDATE_PREFIX), so one request
 * after a payee swap would make the swap the baseline. With no saved check the
 * comparison is reported as not made (no_saved_check).
 *
 * The keys are tried in order: the URL that was probed, as the index files
 * listings, then the normalized resource. A reference the first key lacks
 * comes from the second, so a stray trailing slash still meets the listing it
 * stands for; an unreadable first key stays unavailable.
 */
async function loadArcIndexReferences(resourceKeys: readonly string[]): Promise<ArcIndexReferences> {
  const [first, second] = [...new Set(resourceKeys)];
  if (second === undefined) return loadArcIndexReference(first);
  const [exact, fallback] = await Promise.all([loadArcIndexReference(first), loadArcIndexReference(second)]);
  return {
    catalog: exact.catalog.status === "absent" ? fallback.catalog : exact.catalog,
    lastCheck: exact.lastCheck.status === "absent" ? fallback.lastCheck : exact.lastCheck,
  };
}

async function loadArcIndexReference(resourceKey: string): Promise<ArcIndexReferences> {
  const unavailable: ArcIndexReferences = {
    catalog: { status: "error", source: "arc_offer_index" },
    lastCheck: { status: "error", source: "arc_offer_checks" },
  };
  try {
    const db = getByoaClient();
    const listing = withTimeout(db.from("arc_offer_index")
      .select("listed_payee, listed_at")
      .eq("resource_key", resourceKey)
      .order("listed_at", { ascending: false })
      .limit(1)
      .then((res) => res, () => ({ data: null, error: { code: "fetch_failed" } })),
    { data: null, error: { code: "timeout" } });
    const check = withTimeout(loadLatestSavedCheck(db, resourceKey), { data: null, error: { code: "timeout" } });
    const [listingRes, checkRes] = await Promise.all([listing, check]);

    let catalog: PreflightRefState;
    if (listingRes.error || !Array.isArray(listingRes.data)) {
      catalog = { status: "error", source: "arc_offer_index" };
    } else {
      const row = listingRes.data[0] as { listed_payee?: unknown; listed_at?: unknown } | undefined;
      catalog = typeof row?.listed_payee === "string" && isAddress(row.listed_payee)
        ? {
            status: "found",
            payTo: row.listed_payee.toLowerCase(),
            observedAt: typeof row.listed_at === "string" ? row.listed_at : null,
            source: "arc_offer_index",
          }
        : { status: "absent", source: "arc_offer_index" };
    }

    return { catalog, lastCheck: savedCheckReference(checkRes) };
  } catch {
    return unavailable;
  }
}

type SavedCheckRead = { data: unknown; error: unknown };

const SAVED_PAYEES_LIMIT = 1_000;

/**
 * Veyra's latest saved-check payee per resource key, for many keys in one
 * query: the rows the preflight's last-check reference reads (arc_offer_checks
 * that saw a payee, newest first, the first row per key). Null when the read
 * failed or timed out, so a caller can fail closed.
 */
export async function loadSavedCheckPayees(resourceKeys: readonly string[]): Promise<Map<string, string> | null> {
  const keys = [...new Set(resourceKeys)];
  const payees = new Map<string, string>();
  if (keys.length === 0) return payees;
  try {
    const read: SavedCheckRead = await withTimeout(getByoaClient().from("arc_offer_checks")
      .select("resource_key, live_payee, checked_at")
      .in("resource_key", keys)
      .not("live_payee", "is", null)
      .order("checked_at", { ascending: false })
      .limit(SAVED_PAYEES_LIMIT)
      .then((res) => res, () => ({ data: null, error: { code: "fetch_failed" } })),
    { data: null, error: { code: "timeout" } });
    if (read.error || !Array.isArray(read.data)) return null;
    const seen = new Set<string>();
    for (const row of read.data as Array<{ resource_key?: unknown; live_payee?: unknown }>) {
      if (typeof row.resource_key !== "string" || !keys.includes(row.resource_key) || seen.has(row.resource_key)) continue;
      seen.add(row.resource_key);
      if (typeof row.live_payee === "string" && isAddress(row.live_payee)) payees.set(row.resource_key, row.live_payee.toLowerCase());
    }
    return payees;
  } catch {
    return null;
  }
}

/**
 * Veyra's catalogue payee per resource key, for many keys in one query: the
 * listing the preflight's catalogue reference reads (arc_offer_index, one row
 * per key). Null when the read failed or timed out, so a caller can fail
 * closed.
 */
export async function loadListedPayees(resourceKeys: readonly string[]): Promise<Map<string, string> | null> {
  const keys = [...new Set(resourceKeys)];
  const payees = new Map<string, string>();
  if (keys.length === 0) return payees;
  try {
    const read: SavedCheckRead = await withTimeout(getByoaClient().from("arc_offer_index")
      .select("resource_key, listed_payee")
      .in("resource_key", keys)
      .limit(keys.length)
      .then((res) => res, () => ({ data: null, error: { code: "fetch_failed" } })),
    { data: null, error: { code: "timeout" } });
    if (read.error || !Array.isArray(read.data)) return null;
    for (const row of read.data as Array<{ resource_key?: unknown; listed_payee?: unknown }>) {
      if (typeof row.resource_key !== "string" || !keys.includes(row.resource_key)) continue;
      if (typeof row.listed_payee === "string" && isAddress(row.listed_payee)) payees.set(row.resource_key, row.listed_payee.toLowerCase());
    }
    return payees;
  } catch {
    return null;
  }
}

/** The latest of Veyra's own scheduled checks of a resource that saw a payee. */
function loadLatestSavedCheck(db: ReturnType<typeof getByoaClient>, resourceKey: string): PromiseLike<SavedCheckRead> {
  return db.from("arc_offer_checks")
    .select("live_payee, live_amount, checked_at")
    .eq("resource_key", resourceKey)
    .not("live_payee", "is", null)
    .order("checked_at", { ascending: false })
    .limit(1)
    .then((res) => res, () => ({ data: null, error: { code: "fetch_failed" } }));
}

/** A saved-check read as a payee reference: found, absent, or error. */
function savedCheckReference(read: SavedCheckRead): PreflightRefState {
  if (read.error || !Array.isArray(read.data)) return { status: "error", source: "arc_offer_checks" };
  const row = read.data[0] as { live_payee?: unknown; live_amount?: unknown; checked_at?: unknown } | undefined;
  if (typeof row?.live_payee !== "string" || !isAddress(row.live_payee)) {
    return { status: "absent", source: "arc_offer_checks" };
  }
  const amount = typeof row.live_amount === "string" && /^\d{1,30}$/.test(row.live_amount) && row.live_amount !== "0"
    ? Number(row.live_amount) / 1_000_000
    : null;
  return {
    status: "found",
    payTo: row.live_payee.toLowerCase(),
    priceUsdc: amount,
    observedAt: typeof row.checked_at === "string" ? row.checked_at : null,
    source: "arc_offer_checks",
  };
}

function isReferences(value: ArcIndexReference | ArcIndexReferences): value is ArcIndexReferences {
  return "catalog" in value && "lastCheck" in value;
}

/** The accept a client would sign, read back from the challenge the probe held. */
function offerFrom(captured: Record<string, unknown>[], live: ObservedAccept): PreflightOffer {
  const payTo = live.payTo.toLowerCase();
  const match = captured.map((raw) => readAccept(raw)).find((accept) =>
    accept.network.toLowerCase() === live.network.toLowerCase()
    && accept.payTo.toLowerCase() === payTo
    && accept.priceUsdc !== null && live.priceUsdc !== null
    && Math.abs(accept.priceUsdc - live.priceUsdc) < 1e-12);
  const accept = match ?? live;
  return {
    scheme: accept.scheme,
    network: accept.network.toLowerCase(),
    asset: accept.asset.toLowerCase(),
    payTo,
    amountAtomic: accept.amountAtomic,
    maxTimeoutSeconds: accept.maxTimeoutSeconds,
  };
}

/**
 * Score the observed payment option with the same policy. The public route
 * checks the Arc mainnet offer; the signed clearance has its own legacy
 * method and settlement contract.
 */
export async function computeTrustApiVerdict(input: {
  resource: unknown;
  method?: unknown;
  budgetUsdc: number;
  capability?: string;
  requesterWallet?: string;
  now?: Date;
  publicArc?: boolean;
  catalogueMethod?: (resource: string) => Promise<ProbeMethod | null>;
  probeFetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  arcIndexReference?: ArcIndexReference | ArcIndexReferences;
  /** Overrides PUBLIC_VERDICT_DEADLINE_MS, for tests. */
  deadlineMs?: number;
}): Promise<TrustApiVerdict> {
  /* Started first, so the catalogue lookup counts against it too. */
  const deadline = input.publicArc
    ? AbortSignal.timeout(input.deadlineMs ?? PUBLIC_VERDICT_DEADLINE_MS)
    : null;
  const sellerFetch = deadline ? sellerFetchWithin(deadline, input.probeFetchImpl) : input.probeFetchImpl;
  const resource = normalizeResourceUrl(input.resource);
  /* What is fetched: the URL as given, its trailing slash and query kept.
     `resource` is the identity evidence is filed under, and drops both; but a
     server can answer "/quote/" and "/quote" with different terms, or
     redirect one to the other, and a redirect is refused. */
  const probedUrl = probeTargetUrl(input.resource);
  const capability = typeof input.capability === "string" && input.capability.trim()
    ? input.capability.trim().slice(0, 64)
    : "unspecified";

  if (!Number.isFinite(input.budgetUsdc) || input.budgetUsdc <= 0
    || input.budgetUsdc > TRUST_API_MAX_BUDGET_USDC) {
    throw new TrustApiError("budget_invalid", 400,
      `budgetUsdc must be between 0 and ${TRUST_API_MAX_BUDGET_USDC}.`);
  }

  const now = input.now ?? new Date();
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + TRUST_API_VERDICT_TTL_SECONDS * 1000).toISOString();

  /**
   * Runs a public-route step that reads the seller's live 402. A failure there
   * that is not already a refusal means the seller's answer broke the reader.
   * That is a fact about the seller, refused as a challenge that cannot be
   * parsed, with a block preflight; it is never the 503 that says the service
   * is unavailable, which a guard in allow mode answers by releasing the raw
   * 402.
   */
  const readingSeller = async <T>(method: ProbeMethod, step: () => Promise<T> | T): Promise<T> => {
    try {
      return await step();
    } catch (error) {
      if (!input.publicArc || error instanceof TrustApiError) throw error;
      console.warn("trust_api_seller_challenge_unreadable", {
        errorName: error instanceof Error ? error.name : "unknown_error",
      });
      throw new TrustApiError("no_payable_challenge", 422,
        "The endpoint published no readable HTTP 402 challenge for the method checked.", {
          resource,
          probedUrl,
          method,
          preflight: buildRefusalPreflight({ stage: "unparseable", evaluatedAt: issuedAt, httpStatus: 402 }),
        });
    }
  };

  const firstMethod = typeof input.method === "string" && input.method.trim().toUpperCase() === "GET" ? "GET" : "POST";
  const publicChallenge = input.publicArc ? await readingSeller(firstMethod, () => readPublicArcChallenge({
    resource, target: probedUrl, method: input.method, lookupMethod: input.catalogueMethod, fetchImpl: sellerFetch, now,
  })) : null;
  /* The signed clearance runs on testnets; Arc mainnet payee references and
     the Arc offer conditions do not apply to it. */
  const scope = publicChallenge ? "public_arc" as const : "testnet_clearance" as const;
  const method = publicChallenge?.method ?? parseProbeMethod(input.method);
  const resourceKey = resourceKeyFor(method, resource);
  /* The Arc index keys a listing by its URL as listed, trailing slash kept,
     so the catalogue row and the saved checks are looked up by the URL that
     was probed first, then by the normalized resource. */
  const indexKey = resourceKeyFor(method, probedUrl);

  const historyPromise = loadEndpointObservations(resourceKey, ENDPOINT_HISTORY_LIMIT, publicChallenge ? {
    network: ARC_MAINNET_NETWORK, asset: ARC_MAINNET_USDC_ADDRESS,
  } : undefined);
  const noReferences: ArcIndexReferences = {
    catalog: { status: "absent", source: "arc_offer_index" },
    lastCheck: { status: "absent", source: "arc_offer_checks" },
  };
  const arcIndexPromise: Promise<ArcIndexReferences> = input.arcIndexReference
    ? Promise.resolve(isReferences(input.arcIndexReference)
      ? input.arcIndexReference
      : referencesFromLegacy(input.arcIndexReference))
    : publicChallenge ? loadArcIndexReferences([indexKey, resourceKey]) : Promise.resolve(noReferences);
  const [history, arcIndexReference] = await Promise.all([historyPromise, arcIndexPromise]);
  const lastObservation = (publicChallenge
    ? history.find((row) => row.observed_pay_to && isAddress(row.observed_pay_to) && row.observed_price_usdc !== null)
    : history[0]) ?? null;

  const publicCandidateId = `${PUBLIC_VERDICT_CANDIDATE_PREFIX}${resourceKey.slice(0, 16)}`;
  /** A refusal's preflight, from what the scored probe saw. A refusal never
   *  carries pass: if the probe flags alone trip nothing, the missing usable
   *  offer is the condition that failed. */
  const refusalPreflight = (
    probe: Awaited<ReturnType<typeof probeX402Resource>>,
    livePayTo: string | null,
    network: string | null,
  ): VerdictPreflight => {
    const fromProbe = buildVerdictPreflight({
      probe: {
        reachable: probe.reachable,
        respondedWith402: probe.respondedWith402,
        challengeParseable: probe.challengeParseable,
        criticalFailure: probe.criticalFailure,
        failedChecks: probe.checks.filter((check) => !check.passed).map((check) => check.id),
        httpStatus: probe.httpStatus,
        latencyMs: probe.latencyMs,
        integrityScore: probe.integrityScore,
        challengeTransport: probe.challengeTransport,
      },
      network: publicChallenge ? (probe.observedPayTo ? ARC_MAINNET_NETWORK : null) : network,
      livePayTo: probe.observedPayTo ?? livePayTo,
      priceUsdc: probe.observedPriceUsdc,
      priceUnknown: probe.observedPriceUsdc === null,
      budgetUsdc: input.budgetUsdc,
      references: noReferences,
      scope,
      evaluatedAt: issuedAt,
      reasons: [],
      statisticalEvidenceAvailable: true,
    });
    if (fromProbe.result === "block") return asRefusalPreflight(fromProbe);
    return buildRefusalPreflight({
      stage: publicChallenge ? "no_arc_offer" : "unparseable",
      evaluatedAt: issuedAt,
      httpStatus: probe.httpStatus,
      networks: network ? [network] : [],
    });
  };

  /* The yardstick. With history, drift means "changed since Veyra last looked",
     which is the question an agent actually has. Without it, Veyra reads the
     challenge once to learn what this endpoint claims, and reports that it had
     nothing to compare against. */
  let baseline: ExpectationBaseline;
  let bootstrapDocsUrl = publicChallenge?.docsUrl ?? null;
  let baselineAccept: ObservedAccept | null = null;
  if (lastObservation?.observed_pay_to && lastObservation.observed_price_usdc !== null) {
    baseline = "veyra_history";
    baselineAccept = {
      scheme: "exact",
      network: lastObservation.network,
      asset: lastObservation.observed_asset ?? "",
      payTo: lastObservation.observed_pay_to,
      amountAtomic: String(Math.round(Number(lastObservation.observed_price_usdc) * 1e6)),
      priceUsdc: Number(lastObservation.observed_price_usdc),
      maxTimeoutSeconds: null,
      gatewayBatched: false,
    };
  } else {
    baseline = "first_sighting";
    if (publicChallenge) {
      baselineAccept = publicChallenge.accept;
    } else {
      const bootstrap = await readX402Challenge(probedUrl, method, input.probeFetchImpl);
      baselineAccept = selectBaselineAccept(bootstrap.accepts);
      bootstrapDocsUrl = bootstrap.docsUrl;
    }
  }

  if (!baselineAccept || !isAddress(baselineAccept.payTo)) {
    // Nothing payable was published, so there is nothing to have an opinion
    // about. This is a refusal, not a low score.
    const probe = await readingSeller(method, () => probeX402Resource(
      expectationFromAccept({
        candidateId: `direct:${resourceKey.slice(0, 16)}`,
        resource: probedUrl,
        method,
        accept: baselineAccept ?? {
          scheme: "exact", network: "", asset: "", payTo: zeroAddress,
          amountAtomic: "0", priceUsdc: 0, maxTimeoutSeconds: null, gatewayBatched: false,
        },
      }),
      { fetchImpl: sellerFetch, now },
    ));
    void recordEndpointObservation({
      resourceKey, resourceUrl: resource, method,
      network: baselineAccept?.network ?? "", probe,
      asset: baselineAccept?.asset ?? null,
      candidateId: publicCandidateId,
    });
    throw new TrustApiError(
      probe.reachable ? "no_payable_challenge" : "endpoint_unreachable",
      probe.reachable ? 422 : 502,
      probe.reachable
        ? "The endpoint published no payment option Veyra can evaluate."
        : "The endpoint did not answer.",
      { resource, probedUrl, method, preflight: refusalPreflight(probe, baselineAccept?.payTo ?? null, baselineAccept?.network ?? null) },
    );
  }

  const expectation = expectationFromAccept({
    candidateId: publicCandidateId,
    resource: probedUrl,
    method,
    accept: baselineAccept,
    docsUrl: bootstrapDocsUrl,
  });
  /* Keep what the scored probe was offered. On the public route that is the
     scorable Arc mainnet USDC accepts, plus both challenge channels as the
     probe read them, so a second Arc offer cannot hide behind the scored one
     in any notation, scheme, asset or channel. */
  let probeAccepts: Record<string, unknown>[] = [];
  let probeChannels: ChallengeChannels | null = null;
  const probe = await readingSeller(method, () => probeX402Resource(expectation, {
    fetchImpl: sellerFetch,
    now,
    filterAccepts: (accepts) => {
      probeAccepts = publicChallenge ? scorableArcOffers(accepts) : accepts;
      return probeAccepts;
    },
    observeChannels: (channels) => { probeChannels = channels; },
  }));

  void recordEndpointObservation({
    resourceKey,
    resourceUrl: resource,
    method,
    network: publicChallenge ? ARC_MAINNET_NETWORK : baselineAccept.network,
    probe,
    asset: publicChallenge ? ARC_MAINNET_USDC_ADDRESS : baselineAccept.asset,
    candidateId: publicCandidateId,
  });

  if (publicChallenge && (!probe.observedPayTo || probe.observedPriceUsdc === null)) {
    throw new TrustApiError(probe.reachable ? "arc_quote_unavailable" : "endpoint_unreachable",
      probe.reachable ? 422 : 502, "The live Arc mainnet offer could not be confirmed.",
      { resource, probedUrl, method, preflight: refusalPreflight(probe, null, ARC_MAINNET_NETWORK) });
  }

  const evidence = history.length > 0
    ? buildEvidenceWithHistory(probe, history)
    : buildX402ProbeEvidence([probe]);
  const coverage = marketplaceEvidenceCoverage(evidence);
  const confidenceLevel = evidence.qualityScore.confidenceLevel;
  const confidence = confidenceLevel === "high" ? 0.9 : confidenceLevel === "medium" ? 0.6 : 0.3;

  const summary = summariseEndpointHistory(resourceKey, history, probe.observation);

  const liveAccept: ObservedAccept = {
    ...baselineAccept,
    payTo: probe.observedPayTo ?? baselineAccept.payTo,
    priceUsdc: probe.observedPriceUsdc ?? baselineAccept.priceUsdc,
    amountAtomic: probe.observedPriceUsdc !== null
      ? String(Math.round(probe.observedPriceUsdc * 1e6))
      : baselineAccept.amountAtomic,
  };

  const requestedValueUsdc = liveAccept.priceUsdc ?? 0;
  const evidenceHash = hashCanonical({
    schema: "veyra.trust-api-verdict.v1",
    resourceKey,
    probeVersion: X402_PROBE_VERSION,
    integrityScore: probe.integrityScore,
    observations: summary.observations,
    coverage: coverage.coverage.toFixed(6),
    payTo: liveAccept.payTo.toLowerCase(),
    priceUsdc: requestedValueUsdc.toFixed(6),
    probedAt: probe.probedAt,
  });

  /* The payee the legacy fields compare with: alerts.pay_to_changed and the
     COUNTERPARTY_FARMING risk signal, and through them granted and decision.
     On the public route it is the saved check the preflight compares with,
     never the observation history: callers write that history, so one
     anonymous verdict after a payee swap would otherwise reset these fields.
     The testnet clearance has no Arc reference and keeps its history. */
  const savedCheckPayTo = arcIndexReference.lastCheck.status === "found"
    && typeof arcIndexReference.lastCheck.payTo === "string"
    ? arcIndexReference.lastCheck.payTo.toLowerCase()
    : null;
  const previousPayTo = publicChallenge
    ? savedCheckPayTo
    : lastObservation?.observed_pay_to?.toLowerCase() ?? null;
  const previousPayToNow = publicChallenge ? savedCheckPayTo : summary.payToNow;

  const candidate = candidateFromAccept({ resource, method, accept: liveAccept, capability });
  const trustDecision = buildMarketplaceTrustDecision({
    requesterWallet: input.requesterWallet && isAddress(input.requesterWallet)
      ? getAddress(input.requesterWallet)
      : zeroAddress,
    payTo: getAddress(liveAccept.payTo),
    candidate,
    integrityScore: probe.integrityScore,
    coverage: coverage.coverage,
    confidence,
    evidenceHash,
    capability,
    requestedValueUsdc,
    issuedAt,
    expiresAt: new Date(now.getTime() + TRUST_DECISION_EXPIRY_SECONDS * 1000).toISOString(),
    // A payee that moved since Veyra last looked is exactly the condition the
    // policy must treat as hostile rather than merely note.
    riskSignals: previousPayToNow
      && probe.observedPayTo
      && previousPayToNow !== probe.observedPayTo.toLowerCase()
      ? ["COUNTERPARTY_FARMING"]
      : [],
  });

  const alerts = alertsFrom({
    baseline,
    reachable: probe.reachable,
    challengeParseable: probe.challengeParseable,
    drift: probe.catalogDrift,
    changes: summary.changes,
    liveAccept,
    lastPayTo: previousPayTo,
    lastPayToFrom: publicChallenge ? "saved_check" : "observation",
    quotedZero: probe.quotedZero,
  });

  const priceUnknown = Boolean(publicChallenge && probe.quotedZero);
  const maxExposureUsdc = priceUnknown ? 0 : Math.min(
    input.budgetUsdc,
    trustDecision.policy.maxValueUsdc,
    requestedValueUsdc > 0 ? requestedValueUsdc : input.budgetUsdc,
  );
  const granted = !priceUnknown && trustDecision.decision !== "DENY"
    && trustDecision.decision !== "REVIEW_REQUIRED"
    && requestedValueUsdc <= input.budgetUsdc
    && alerts.every((alert) => alert.severity !== "critical");

  const explanation = granted
    ? `${candidate.origin} answers a conformant challenge at integrity ${probe.integrityScore}/100, `
      + `with ${summary.observations} observation(s) on record and ${Math.round(coverage.coverage * 100)}% evidence coverage. `
      + `The quote is within your budget; exposure at this quote is at most ${maxExposureUsdc.toFixed(6)} USDC. `
      + `${BRAND.name} does not pay: your own x402 client does, under your own rules.`
    : alerts.find((alert) => alert.severity === "critical")?.detail
      ?? (priceUnknown
        ? "The empty probe returned a zero quote. Check the actual request for its price before paying."
        : requestedValueUsdc > input.budgetUsdc
        ? `The endpoint asks ${requestedValueUsdc.toFixed(6)} USDC, above the ${input.budgetUsdc.toFixed(6)} USDC budget.`
        : `Evidence does not support paying this counterparty: ${trustDecision.reasons.join(", ")}.`);

  const failedChecks = probe.checks.filter((check) => !check.passed).map((check) => check.id);
  const effectiveNetwork = publicChallenge ? ARC_MAINNET_NETWORK : liveAccept.network;
  const lastObservationPriceRaw = lastObservation?.observed_price_usdc !== null && lastObservation?.observed_price_usdc !== undefined
    ? Number(lastObservation.observed_price_usdc)
    : null;
  const offer = await readingSeller(method, () => offerFrom(probeAccepts, { ...liveAccept, network: effectiveNetwork }));
  /* The scored offer is counted as well as every Arc accept the census read,
     so the accept that was evaluated can never be missing from
     multiple_arc_offers, whatever the census reads past. */
  const arcOffers = publicChallenge
    ? await readingSeller(method, () => [
        ...publicChallenge.arcOffers,
        ...arcOffersIn(probeChannels),
        { payTo: offer.payTo, amountAtomic: offer.amountAtomic, asset: offer.asset, scheme: offer.scheme },
      ])
    : [];
  /* What an x402 client reads in each 402 that was read (see clientChallenge):
     it must be an x402 v2 challenge, and a note says when the first accept a
     client registered for every eip155 network signs there is not this offer. */
  const clientViews = publicChallenge
    ? await readingSeller(method, () => [clientChallenge(publicChallenge.channels), clientChallenge(probeChannels)])
    : [];
  const clientVersionProblem = clientViews.find((view) => view?.versionProblem)?.versionProblem ?? null;
  const otherFirst = clientViews
    .map((view) => view?.firstSelected ?? null)
    .find((raw): raw is Record<string, unknown> => raw !== null && !isEvaluatedOffer(raw, offer));
  const preflight = buildVerdictPreflight({
    probe: {
      reachable: probe.reachable,
      respondedWith402: probe.respondedWith402,
      challengeParseable: probe.challengeParseable,
      criticalFailure: probe.criticalFailure,
      failedChecks,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      integrityScore: probe.integrityScore,
      challengeTransport: probe.challengeTransport,
    },
    network: effectiveNetwork,
    livePayTo: probe.observedPayTo ?? liveAccept.payTo,
    priceUsdc: requestedValueUsdc,
    priceUnknown,
    budgetUsdc: input.budgetUsdc,
    references: arcIndexReference,
    arcOffers,
    offer,
    clientVersionProblem,
    otherAcceptFirst: otherFirst ? describeOtherAccept(otherFirst) : null,
    scope,
    evaluatedAt: issuedAt,
    /* Only for the price note. The public verdict's own observations are never
       a payee reference (see loadArcIndexReference). */
    lastObservationPriceUsdc: lastObservationPriceRaw !== null && Number.isFinite(lastObservationPriceRaw)
      ? lastObservationPriceRaw
      : null,
    reasons: trustDecision.reasons,
    statisticalEvidenceAvailable: evidence.statisticalEvidenceAvailable,
  });

  return {
    verdictVersion: TRUST_API_VERDICT_VERSION,
    probeVersion: X402_PROBE_VERSION,
    policyVersion: TRUST_POLICY_VERSION,
    resource,
    probedUrl,
    resourceKey,
    method,
    baseline,
    decision: trustDecision.decision,
    granted,
    payTo: liveAccept.payTo,
    network: effectiveNetwork,
    priceUsdc: requestedValueUsdc,
    maxExposureUsdc,
    postCallVerificationRequired: trustDecision.policy.evaluatorRequired,
    probe: {
      reachable: probe.reachable,
      respondedWith402: probe.respondedWith402,
      challengeParseable: probe.challengeParseable,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      integrityScore: probe.integrityScore,
      catalogDrift: probe.catalogDrift,
      criticalFailure: probe.criticalFailure,
      failedChecks,
    },
    evidence: {
      coverage: Math.round(coverage.coverage * 100),
      observedDimensions: coverage.observed,
      missingDimensions: MARKETPLACE_EVIDENCE_DIMENSIONS.filter(
        (dimension) => !coverage.observed.includes(dimension),
      ),
      statisticalEvidenceAvailable: evidence.statisticalEvidenceAvailable,
      observations: summary.observations,
    },
    alerts,
    preflight,
    reasons: trustDecision.reasons,
    explanation,
    evidenceHash,
    issuedAt,
    expiresAt,
    trustDecision,
  };
}

/** A stable id for a verdict, so a caller can reference one in an outcome. */
export function newVerdictId() {
  return `vvd_${randomBytes(8).toString("hex")}`;
}
