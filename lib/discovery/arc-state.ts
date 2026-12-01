/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { BRAND } from "../brand.ts";
import { getByoaClient } from "../byoa/service.ts";
import { ARC_MAINNET_NETWORK } from "../wallet/arc.ts";
import type { ArcOfferIndexSummary } from "./arc-offer-index.ts";
import type { OfferSource } from "./offers.ts";

export const ARC_STATE_LISTINGS_WINDOW_DAYS = 7;
export const ARC_STATE_CHECKS_WINDOW_DAYS = 30;
export const ARC_STATE_SQL_PATH = "docs/state-of-arc-x402.sql";
export const ARC_STATE_SQL_GITHUB_URL = `https://github.com/mioku50/Veyra/blob/main/${ARC_STATE_SQL_PATH}`;

const INDEX = "arc_offer_index";
const CHECKS = "arc_offer_checks";
const OBSERVATIONS = "x402_endpoint_observations";
const SNAPSHOTS = "arc_state_snapshots";

const ONE_DAY_MS = 86_400_000;
const PAGE_SIZE = 1_000;
const MAX_ROWS = 50_000;

export type ArcStateListingRow = {
  hostname: string;
  method: "GET" | "POST";
  sources: OfferSource[];
  listed_amount: string;
};

export type ArcStateCheckRow = {
  resource_key: string;
  checked_at: string;
  http_status: number | null;
  arc_challenge: boolean;
  live_amount: string | null;
  live_payee: string | null;
  drift: string[];
  latency_ms?: number | null;
  /** The catalogue payee the check compared with. Read for the payee-pair breakdown. */
  listed_payee?: string | null;
};

/** One unordered pair of payees seen on either side of payto_changed checks. */
export type ArcStatePayeeChangePair = {
  /** Lowercase, sorted. */
  payees: [string, string];
  /** Checks whose catalogue and live payee were this pair. */
  events: number;
  endpoints: number;
  /** Distinct hostnames of those endpoints, or null when hostnames were not read. */
  hosts: number | null;
  /** events / drift.paytoChangedCount. */
  share: number | null;
};

export type ArcStatePriorSnapshotPayload = {
  overview: {
    listings: number;
    distinctHosts: number;
    checksInWindow: number;
  };
  liveness: {
    arcChallengeRate: number | null;
  };
  drift: {
    anyRate: number | null;
  };
};

export type ArcStatePriorSnapshot = {
  snapshot_month: string;
  snapshot_at: string;
  payload: ArcStatePriorSnapshotPayload;
};

export type ArcStatePriceBucket = {
  id:
    | "zero_or_dynamic"
    | "under_0_01"
    | "0_01_to_under_0_10"
    | "exact_0_10"
    | "over_0_10_to_1_00"
    | "over_1_00";
  label: string;
  count: number;
  share: number | null;
};

export type ArcStateSourceStats = {
  count: number;
  share: number | null;
};

export type ArcStateLatencyStats = {
  medianMs: number | null;
  sampleSize: number;
  source: "arc_offer_checks" | "x402_endpoint_observations" | "none";
};

export type ArcStateReport = {
  schemaVersion: 1;
  /** live: recomputed from the tables on each cache refresh. snapshot: a stored month, frozen when it was written. */
  kind: "live" | "snapshot";
  /** When these figures were computed. */
  computedAt: string;
  /** The month the figures fall in. On a live report this is the current month, not a stored snapshot. */
  snapshotMonth: string;
  snapshotAt: string;
  windows: {
    listingsDays: typeof ARC_STATE_LISTINGS_WINDOW_DAYS;
    checksDays: typeof ARC_STATE_CHECKS_WINDOW_DAYS;
  };
  overview: {
    listings: number;
    distinctHosts: number;
    checksInWindow: number;
    distinctCheckedEndpoints: number;
  };
  liveness: {
    reachableCount: number;
    reachableRate: number | null;
    http402Count: number;
    http402Rate: number | null;
    arcChallengeCount: number;
    arcChallengeRate: number | null;
  };
  drift: {
    anyCount: number;
    anyRate: number | null;
    paytoChangedCount: number;
    paytoChangedRate: number | null;
    /** Distinct endpoints with at least one payto_changed check in the window. */
    paytoChangedEndpoints: number;
    /** The top five payee pairs behind payto_changed, largest first. A host is not an operator: one pair can span many hosts. */
    payeeChangePairs: ArcStatePayeeChangePair[];
    priceChangedCount: number;
    priceChangedRate: number | null;
    railChangedCount: number;
    railChangedRate: number | null;
  };
  changes: {
    withinWindow: {
      endpointsWithMultipleChecks: number;
      payeeChangeEvents: number;
      endpointsWithPayeeChange: number;
      priceChangeEvents: number;
      endpointsWithPriceChange: number;
    };
    sincePriorSnapshot: {
      priorSnapshotMonth: string;
      priorSnapshotAt: string;
      listingsDelta: number;
      distinctHostsDelta: number;
      checksInWindowDelta: number;
      arcChallengeRateDelta: number | null;
      driftAnyRateDelta: number | null;
      /* The four counts below cover the checks from coverageFrom on. Each
         endpoint's first check after the prior snapshot is compared with
         its last check before it, when that check is still kept. */
      payeeChangeEventsSincePrior: number;
      priceChangeEventsSincePrior: number;
      paytoDriftChecksSincePrior: number;
      priceDriftChecksSincePrior: number;
      /** Where the checks behind the four counts start: one recheck interval (72 h) before priorSnapshotAt, or the oldest check still kept if that is later. */
      coverageFrom: string;
      /**
       * True when the kept checks reach back to one recheck interval before
       * the prior snapshot, so the counts cover the whole period since it.
       * False when checks from that period were deleted (they are kept 30
       * days): the counts are then a lower bound, from coverageFrom only.
       */
      complete: boolean;
    } | null;
  };
  concentration: {
    top1Host: string | null;
    top1Share: number | null;
    top5Share: number | null;
    top5Hosts: Array<{
      hostname: string;
      listings: number;
      share: number | null;
    }>;
  };
  methods: {
    GET: ArcStateSourceStats;
    POST: ArcStateSourceStats;
  };
  pricing: {
    exactTenCentsCount: number;
    exactTenCentsShare: number | null;
    buckets: ArcStatePriceBucket[];
  };
  sources: {
    circle: ArcStateSourceStats;
    bazaar: ArcStateSourceStats;
    erc8004: ArcStateSourceStats;
    multiSourceCount: number;
  };
  latency: ArcStateLatencyStats;
  methodology: {
    attribution: string;
    checkDefinition: string;
    indexedSources: OfferSource[];
    exclusions: string[];
    limitations: string[];
    sqlQueryPath: string;
    sqlQueryUrl: string;
  };
};

/** Exact rational rounding to 4 decimal places matching PostgreSQL ROUND(numeric, 4). */
function roundRate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  const scaled = BigInt(numerator) * 10_000n;
  const den = BigInt(denominator);
  const quotient = scaled / den;
  const remainder = scaled % den;
  const rounded = remainder * 2n >= den ? quotient + 1n : quotient;
  return Number(rounded) / 10_000;
}

function round4Delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 10_000) / 10_000;
}

function medianMs(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.round(raw * 10) / 10;
}

export function buildArcStateMethodology(): ArcStateReport["methodology"] {
  return {
    attribution: `Observed by ${BRAND.name}`,
    checkDefinition:
      "Each check is one unpaid HTTP request using the catalogued method, with no payment header and no USDC spent. It inspects only the live HTTP 402 payment challenge and says nothing about whether a seller delivers results after payment.",
    indexedSources: ["circle", "bazaar", "erc8004"],
    exclusions: [
      "Templated URLs, query-bearing URLs, IP literals, non-HTTPS endpoints, and private or local hosts.",
      "Listings without an Arc Mainnet (eip155:5042) USDC payment option or with a zero burn address.",
      "Empty-request live quotes returning 0 atomic units are treated as dynamic per-request pricing rather than price drift.",
    ],
    limitations: [
      "Unpaid checks run on a leased queue capped at 72 endpoints per batch and 24 endpoints per host per batch, on a 72-hour recheck interval.",
      "Catalog drift measures divergence between catalogued payment terms and live HTTP 402 responses; it can reflect stale catalog metadata as well as endpoint changes.",
      "Per-check latency on arc_offer_checks was introduced in November 2026; when that window column has zero samples, median latency falls back transparently to Arc Mainnet probes in x402_endpoint_observations.",
      "Median latency counts only checks that received an HTTP response. A timeout or refused connection records the time to failure, not a response time, and is left out.",
      "A host is not an operator: one operator can run many hosts and rotate payees across them, so payee drift is broken down by payee pair as well as counted per check.",
      "Only aggregates are stored. Checks older than 30 days are deleted and listings are overwritten when they change, so these figures cannot be recomputed from the tables later.",
      "Changes since the prior snapshot compare each endpoint's first check after it with its last check before it. When checks from one recheck interval before the prior snapshot have been deleted, those counts start at the oldest kept check (coverageFrom) and are marked incomplete.",
    ],
    sqlQueryPath: ARC_STATE_SQL_PATH,
    sqlQueryUrl: ARC_STATE_SQL_GITHUB_URL,
  };
}

/**
 * A check's latency is a response time only when the endpoint answered. A
 * timeout or a refused connection records the time to failure instead, which
 * would read as a slow response.
 */
function hasResponseLatency(check: ArcStateCheckRow): check is ArcStateCheckRow & { latency_ms: number } {
  return check.http_status !== null
    && typeof check.latency_ms === "number" && Number.isFinite(check.latency_ms) && check.latency_ms >= 0;
}

/** How long a checked endpoint waits before it is due again (see methodology). */
export const ARC_STATE_RECHECK_INTERVAL_HOURS = 72;

type ChangeTransitions = {
  endpointsWithMultipleChecks: number;
  payeeTransitionsMs: number[];
  priceTransitionsMs: number[];
  endpointsWithPayeeChange: number;
  endpointsWithPriceChange: number;
};

/**
 * Payee and price changes per endpoint, each check compared with the
 * endpoint's previous check that saw a payee (or a price). A check with
 * nothing to compare with is not a change.
 */
function changeTransitions(checks: ReadonlyArray<ArcStateCheckRow>): ChangeTransitions {
  const checksByKey = new Map<string, ArcStateCheckRow[]>();
  for (const check of checks) {
    const group = checksByKey.get(check.resource_key) ?? [];
    group.push(check);
    checksByKey.set(check.resource_key, group);
  }
  const result: ChangeTransitions = {
    endpointsWithMultipleChecks: 0,
    payeeTransitionsMs: [],
    priceTransitionsMs: [],
    endpointsWithPayeeChange: 0,
    endpointsWithPriceChange: 0,
  };
  for (const group of checksByKey.values()) {
    if (group.length >= 2) result.endpointsWithMultipleChecks += 1;
    const chronological = [...group].sort(
      (left, right) => Date.parse(left.checked_at) - Date.parse(right.checked_at),
    );
    let previousPayee: string | null = null;
    let previousAmount: string | null = null;
    let payeeChangedForEndpoint = false;
    let priceChangedForEndpoint = false;

    for (const check of chronological) {
      const checkedMs = Date.parse(check.checked_at);
      if (check.live_payee) {
        const normalizedPayee = check.live_payee.toLowerCase();
        if (previousPayee !== null && normalizedPayee !== previousPayee) {
          result.payeeTransitionsMs.push(checkedMs);
          payeeChangedForEndpoint = true;
        }
        previousPayee = normalizedPayee;
      }
      if (check.live_amount && check.live_amount !== "0") {
        if (previousAmount !== null && check.live_amount !== previousAmount) {
          result.priceTransitionsMs.push(checkedMs);
          priceChangedForEndpoint = true;
        }
        previousAmount = check.live_amount;
      }
    }

    if (payeeChangedForEndpoint) result.endpointsWithPayeeChange += 1;
    if (priceChangedForEndpoint) result.endpointsWithPriceChange += 1;
  }
  return result;
}

export function computeArcStateReport(input: {
  snapshotAt: Date;
  listings: ReadonlyArray<ArcStateListingRow>;
  checks: ReadonlyArray<ArcStateCheckRow>;
  fallbackLatenciesMs?: ReadonlyArray<number>;
  priorSnapshot?: ArcStatePriorSnapshot | null;
  /** Hostname per resource_key, for the payee-pair host counts. Omitted: hosts are not reported. */
  hostnameByKey?: ReadonlyMap<string, string> | null;
  /**
   * Checks older than the window, still kept, from one recheck interval
   * before the prior snapshot. Used only as each endpoint's baseline for the
   * changes since the prior snapshot, never for the window's own figures.
   */
  baselineChecks?: ReadonlyArray<ArcStateCheckRow>;
  /**
   * The oldest check still kept. Omitted: checks are taken to be kept from
   * the window start, as the 30-day pruning keeps them. Null: unknown, so the
   * changes since the prior snapshot are not called complete.
   */
  checksRetainedFrom?: string | null;
}): ArcStateReport {
  const snapshotIso = input.snapshotAt.toISOString();
  const snapshotMonth = snapshotIso.slice(0, 7) + "-01";
  const listingCount = input.listings.length;

  const hostCounts = new Map<string, number>();
  let getCount = 0;
  let postCount = 0;
  let exactTenCentsCount = 0;
  let bucketZero = 0;
  let bucketUnder001 = 0;
  let bucket001ToUnder010 = 0;
  let bucketExact010 = 0;
  let bucketOver010To100 = 0;
  let bucketOver100 = 0;
  let sourceCircle = 0;
  let sourceBazaar = 0;
  let sourceErc8004 = 0;
  let multiSourceCount = 0;

  for (const row of input.listings) {
    if (row.hostname) {
      hostCounts.set(row.hostname, (hostCounts.get(row.hostname) ?? 0) + 1);
    }
    if (row.method === "GET") getCount += 1;
    else if (row.method === "POST") postCount += 1;

    if (row.listed_amount === "100000") exactTenCentsCount += 1;
    const amount = BigInt(row.listed_amount);
    if (amount === 0n) bucketZero += 1;
    else if (amount < 10_000n) bucketUnder001 += 1;
    else if (amount < 100_000n) bucket001ToUnder010 += 1;
    else if (amount === 100_000n) bucketExact010 += 1;
    else if (amount <= 1_000_000n) bucketOver010To100 += 1;
    else bucketOver100 += 1;

    if (row.sources.includes("circle")) sourceCircle += 1;
    if (row.sources.includes("bazaar")) sourceBazaar += 1;
    if (row.sources.includes("erc8004")) sourceErc8004 += 1;
    if (row.sources.length > 1) multiSourceCount += 1;
  }

  const sortedHosts = [...hostCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  const top5Hosts = sortedHosts.slice(0, 5).map(([hostname, listings]) => ({
    hostname,
    listings,
    share: roundRate(listings, listingCount),
  }));
  const top1Listings = top5Hosts[0]?.listings ?? 0;
  const top5Listings = top5Hosts.reduce((sum, host) => sum + host.listings, 0);

  const checkCount = input.checks.length;
  const checkedKeys = new Set<string>();
  const checkLatencies: number[] = [];

  let reachableCount = 0;
  let http402Count = 0;
  let arcChallengeCount = 0;
  let anyCount = 0;
  let paytoChangedCount = 0;
  let priceChangedCount = 0;
  let railChangedCount = 0;
  const paytoChangedKeys = new Set<string>();
  const pairs = new Map<string, { payees: [string, string]; events: number; keys: Set<string> }>();

  for (const check of input.checks) {
    checkedKeys.add(check.resource_key);

    if (check.http_status !== null) reachableCount += 1;
    if (check.http_status === 402) http402Count += 1;
    if (check.arc_challenge === true) arcChallengeCount += 1;

    const drift = Array.isArray(check.drift) ? check.drift : [];
    if (drift.length > 0) anyCount += 1;
    if (drift.includes("payto_changed")) {
      paytoChangedCount += 1;
      paytoChangedKeys.add(check.resource_key);
      const listed = check.listed_payee?.toLowerCase() ?? null;
      const live = check.live_payee?.toLowerCase() ?? null;
      if (listed && live && listed !== live) {
        const payees = [listed, live].sort() as [string, string];
        const id = payees.join("|");
        const pair = pairs.get(id) ?? { payees, events: 0, keys: new Set<string>() };
        pair.events += 1;
        pair.keys.add(check.resource_key);
        pairs.set(id, pair);
      }
    }
    if (drift.includes("price_changed")) priceChangedCount += 1;
    if (drift.includes("rail_changed")) railChangedCount += 1;

    if (hasResponseLatency(check)) checkLatencies.push(check.latency_ms);
  }

  const withinWindow = changeTransitions(input.checks);

  const reachableRate = roundRate(reachableCount, checkCount);
  const http402Rate = roundRate(http402Count, checkCount);
  const arcChallengeRate = roundRate(arcChallengeCount, checkCount);
  const anyRate = roundRate(anyCount, checkCount);
  const paytoChangedRate = roundRate(paytoChangedCount, checkCount);
  const hostnameByKey = input.hostnameByKey ?? null;
  const payeeChangePairs: ArcStatePayeeChangePair[] = [...pairs.values()]
    .sort((left, right) => right.events - left.events
      || right.keys.size - left.keys.size
      || left.payees.join("|").localeCompare(right.payees.join("|")))
    .slice(0, 5)
    .map((pair) => {
      let hosts: number | null = null;
      if (hostnameByKey) {
        const names = new Set<string>();
        for (const key of pair.keys) {
          const hostname = hostnameByKey.get(key);
          if (hostname) names.add(hostname);
        }
        hosts = names.size;
      }
      return {
        payees: pair.payees,
        events: pair.events,
        endpoints: pair.keys.size,
        hosts,
        share: roundRate(pair.events, paytoChangedCount),
      };
    });
  const priceChangedRate = roundRate(priceChangedCount, checkCount);
  const railChangedRate = roundRate(railChangedCount, checkCount);

  let sincePriorSnapshot: ArcStateReport["changes"]["sincePriorSnapshot"] = null;
  if (input.priorSnapshot) {
    const prior = input.priorSnapshot;
    const priorAtIso = new Date(prior.snapshot_at).toISOString();
    const priorAtMs = Date.parse(priorAtIso);
    /* Each endpoint's first check after the prior snapshot needs its last
       check before it, which the scheduler made at most one recheck interval
       earlier. Checks older than the window are kept only as that baseline. */
    const baselineFromMs = priorAtMs - ARC_STATE_RECHECK_INTERVAL_HOURS * 3_600_000;
    const windowStartMs = input.snapshotAt.getTime() - ARC_STATE_CHECKS_WINDOW_DAYS * ONE_DAY_MS;
    const retainedFromMs = input.checksRetainedFrom === undefined
      ? windowStartMs
      : input.checksRetainedFrom === null ? null : Date.parse(input.checksRetainedFrom);
    const complete = retainedFromMs !== null && Number.isFinite(retainedFromMs) && retainedFromMs <= baselineFromMs;
    const coverageFromMs = Math.max(
      retainedFromMs !== null && Number.isFinite(retainedFromMs) ? retainedFromMs : windowStartMs,
      baselineFromMs,
    );
    const covered = [
      ...(input.baselineChecks ?? []).filter((check) => {
        const checkedMs = Date.parse(check.checked_at);
        return checkedMs >= coverageFromMs && checkedMs < windowStartMs;
      }),
      ...input.checks,
    ];
    const sincePrior = changeTransitions(covered);
    let paytoDriftChecksSincePrior = 0;
    let priceDriftChecksSincePrior = 0;
    for (const check of covered) {
      if (Date.parse(check.checked_at) > priorAtMs) {
        if (check.drift.includes("payto_changed")) paytoDriftChecksSincePrior += 1;
        if (check.drift.includes("price_changed")) priceDriftChecksSincePrior += 1;
      }
    }
    sincePriorSnapshot = {
      priorSnapshotMonth: prior.snapshot_month,
      priorSnapshotAt: priorAtIso,
      listingsDelta: listingCount - (prior.payload.overview?.listings ?? 0),
      distinctHostsDelta: hostCounts.size - (prior.payload.overview?.distinctHosts ?? 0),
      checksInWindowDelta: checkCount - (prior.payload.overview?.checksInWindow ?? 0),
      arcChallengeRateDelta: round4Delta(arcChallengeRate, prior.payload.liveness?.arcChallengeRate ?? null),
      driftAnyRateDelta: round4Delta(anyRate, prior.payload.drift?.anyRate ?? null),
      payeeChangeEventsSincePrior: sincePrior.payeeTransitionsMs.filter((ts) => ts > priorAtMs).length,
      priceChangeEventsSincePrior: sincePrior.priceTransitionsMs.filter((ts) => ts > priorAtMs).length,
      paytoDriftChecksSincePrior,
      priceDriftChecksSincePrior,
      coverageFrom: new Date(coverageFromMs).toISOString(),
      complete,
    };
  }

  const validFallbackLatencies = (input.fallbackLatenciesMs ?? []).filter(
    (value) => typeof value === "number" && Number.isFinite(value) && value >= 0,
  );
  const latency: ArcStateLatencyStats = checkLatencies.length > 0
    ? {
        medianMs: medianMs(checkLatencies),
        sampleSize: checkLatencies.length,
        source: "arc_offer_checks",
      }
    : validFallbackLatencies.length > 0
      ? {
          medianMs: medianMs(validFallbackLatencies),
          sampleSize: validFallbackLatencies.length,
          source: "x402_endpoint_observations",
        }
      : {
          medianMs: null,
          sampleSize: 0,
          source: "none",
        };

  return {
    schemaVersion: 1,
    kind: "live",
    computedAt: snapshotIso,
    snapshotMonth,
    snapshotAt: snapshotIso,
    windows: {
      listingsDays: ARC_STATE_LISTINGS_WINDOW_DAYS,
      checksDays: ARC_STATE_CHECKS_WINDOW_DAYS,
    },
    overview: {
      listings: listingCount,
      distinctHosts: hostCounts.size,
      checksInWindow: checkCount,
      distinctCheckedEndpoints: checkedKeys.size,
    },
    liveness: {
      reachableCount,
      reachableRate,
      http402Count,
      http402Rate,
      arcChallengeCount,
      arcChallengeRate,
    },
    drift: {
      anyCount,
      anyRate,
      paytoChangedCount,
      paytoChangedRate,
      paytoChangedEndpoints: paytoChangedKeys.size,
      payeeChangePairs,
      priceChangedCount,
      priceChangedRate,
      railChangedCount,
      railChangedRate,
    },
    changes: {
      withinWindow: {
        endpointsWithMultipleChecks: withinWindow.endpointsWithMultipleChecks,
        payeeChangeEvents: withinWindow.payeeTransitionsMs.length,
        endpointsWithPayeeChange: withinWindow.endpointsWithPayeeChange,
        priceChangeEvents: withinWindow.priceTransitionsMs.length,
        endpointsWithPriceChange: withinWindow.endpointsWithPriceChange,
      },
      sincePriorSnapshot,
    },
    concentration: {
      top1Host: top5Hosts[0]?.hostname ?? null,
      top1Share: listingCount > 0 ? roundRate(top1Listings, listingCount) : null,
      top5Share: listingCount > 0 ? roundRate(top5Listings, listingCount) : null,
      top5Hosts,
    },
    methods: {
      GET: { count: getCount, share: roundRate(getCount, listingCount) },
      POST: { count: postCount, share: roundRate(postCount, listingCount) },
    },
    pricing: {
      exactTenCentsCount,
      exactTenCentsShare: roundRate(exactTenCentsCount, listingCount),
      buckets: [
        {
          id: "zero_or_dynamic",
          label: "0 USDC (dynamic / per-request)",
          count: bucketZero,
          share: roundRate(bucketZero, listingCount),
        },
        {
          id: "under_0_01",
          label: "Under $0.01 USDC",
          count: bucketUnder001,
          share: roundRate(bucketUnder001, listingCount),
        },
        {
          id: "0_01_to_under_0_10",
          label: "$0.01 to <$0.10 USDC",
          count: bucket001ToUnder010,
          share: roundRate(bucket001ToUnder010, listingCount),
        },
        {
          id: "exact_0_10",
          label: "Exactly $0.10 USDC",
          count: bucketExact010,
          share: roundRate(bucketExact010, listingCount),
        },
        {
          id: "over_0_10_to_1_00",
          label: ">$0.10 to $1.00 USDC",
          count: bucketOver010To100,
          share: roundRate(bucketOver010To100, listingCount),
        },
        {
          id: "over_1_00",
          label: "Over $1.00 USDC",
          count: bucketOver100,
          share: roundRate(bucketOver100, listingCount),
        },
      ],
    },
    sources: {
      circle: { count: sourceCircle, share: roundRate(sourceCircle, listingCount) },
      bazaar: { count: sourceBazaar, share: roundRate(sourceBazaar, listingCount) },
      erc8004: { count: sourceErc8004, share: roundRate(sourceErc8004, listingCount) },
      multiSourceCount,
    },
    latency,
    methodology: buildArcStateMethodology(),
  };
}

async function readWindowRows<T>(
  readPage: (start: number, end: number) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>,
): Promise<{ rows: T[]; error: { code?: string; message?: string } | null }> {
  const rows: T[] = [];
  for (let start = 0; start < MAX_ROWS; start += PAGE_SIZE) {
    const { data, error } = await readPage(start, start + PAGE_SIZE - 1);
    if (error) return { rows: [], error };
    if (!Array.isArray(data)) return { rows: [], error: { message: "invalid_response" } };
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

function isMissingColumnError(error: { code?: string; message?: string } | null, column: string) {
  if (!error) return false;
  return error.code === "42703"
    || error.code === "PGRST204"
    || Boolean(error.message?.includes(column));
}

/**
 * Hostnames of the endpoints behind payto_changed checks, for the payee-pair
 * host counts. Best effort: on any failure the pairs report hosts as null
 * rather than the report failing.
 */
async function readHostnamesForPayeeDrift(
  db: ReturnType<typeof getByoaClient>,
  checks: ReadonlyArray<ArcStateCheckRow>,
): Promise<Map<string, string> | null> {
  const keys = [...new Set(checks
    .filter((check) => Array.isArray(check.drift) && check.drift.includes("payto_changed"))
    .map((check) => check.resource_key)
    .filter((key) => /^[0-9a-f]{64}$/.test(key)))];
  const hostnames = new Map<string, string>();
  if (keys.length === 0) return hostnames;
  try {
    for (let start = 0; start < keys.length; start += 100) {
      const chunk = keys.slice(start, start + 100);
      const { data, error } = await db.from(INDEX)
        .select("resource_key, hostname")
        .in("resource_key", chunk)
        .abortSignal(AbortSignal.timeout(4_000));
      if (error || !Array.isArray(data)) return null;
      for (const row of data as Array<{ resource_key?: unknown; hostname?: unknown }>) {
        if (typeof row.resource_key === "string" && typeof row.hostname === "string" && chunk.includes(row.resource_key)) {
          hostnames.set(row.resource_key, row.hostname);
        }
      }
    }
    return hostnames;
  } catch {
    return null;
  }
}

/**
 * What the changes since the prior snapshot are compared against: the oldest
 * check still kept, and the kept checks before the window from one recheck
 * interval before the prior snapshot. A failed read leaves the retention
 * unknown, so the counts are not called complete.
 */
async function readSincePriorBaseline(
  db: ReturnType<typeof getByoaClient>,
  prior: ArcStatePriorSnapshot,
  checksCutoff: string,
): Promise<{ baselineChecks: ArcStateCheckRow[]; checksRetainedFrom: string | null }> {
  const priorAtMs = Date.parse(new Date(prior.snapshot_at).toISOString());
  if (!Number.isFinite(priorAtMs)) return { baselineChecks: [], checksRetainedFrom: null };
  const baselineFrom = new Date(priorAtMs - ARC_STATE_RECHECK_INTERVAL_HOURS * 3_600_000).toISOString();
  try {
    const oldest = await db.from(CHECKS)
      .select("checked_at")
      .order("checked_at", { ascending: true })
      .limit(1)
      .abortSignal(AbortSignal.timeout(3_000));
    const oldestRow = !oldest.error && Array.isArray(oldest.data)
      ? oldest.data[0] as { checked_at?: unknown } | undefined
      : undefined;
    const checksRetainedFrom = typeof oldestRow?.checked_at === "string" ? oldestRow.checked_at : null;
    if (Date.parse(baselineFrom) >= Date.parse(checksCutoff)) return { baselineChecks: [], checksRetainedFrom };
    const before = await readWindowRows<ArcStateCheckRow>((start, end) =>
      db.from(CHECKS)
        .select("resource_key, checked_at, http_status, arc_challenge, live_amount, live_payee, listed_payee, drift")
        .gte("checked_at", baselineFrom)
        .lt("checked_at", checksCutoff)
        .order("checked_at", { ascending: true })
        .order("resource_key", { ascending: true })
        .range(start, end)
        .abortSignal(AbortSignal.timeout(5_000)),
    );
    return before.error
      ? { baselineChecks: [], checksRetainedFrom: null }
      : { baselineChecks: before.rows, checksRetainedFrom };
  } catch {
    return { baselineChecks: [], checksRetainedFrom: null };
  }
}

export async function readLiveArcStateReport(now = new Date()): Promise<ArcStateReport | null> {
  try {
    const db = getByoaClient();
    const snapshotIso = now.toISOString();
    const currentMonthStart = snapshotIso.slice(0, 7) + "-01";
    const listingsCutoff = new Date(now.getTime() - ARC_STATE_LISTINGS_WINDOW_DAYS * ONE_DAY_MS).toISOString();
    const checksCutoff = new Date(now.getTime() - ARC_STATE_CHECKS_WINDOW_DAYS * ONE_DAY_MS).toISOString();

    const listingsResult = await readWindowRows<ArcStateListingRow>((start, end) =>
      db.from(INDEX)
        .select("hostname, method, sources, listed_amount")
        .gte("listed_at", listingsCutoff)
        .lte("listed_at", snapshotIso)
        .order("resource_key", { ascending: true })
        .range(start, end)
        .abortSignal(AbortSignal.timeout(5_000)),
    );
    if (listingsResult.error) return null;

    let checksResult = await readWindowRows<ArcStateCheckRow>((start, end) =>
      db.from(CHECKS)
        .select("resource_key, checked_at, http_status, arc_challenge, live_amount, live_payee, listed_payee, drift, latency_ms")
        .gte("checked_at", checksCutoff)
        .lte("checked_at", snapshotIso)
        .order("checked_at", { ascending: true })
        .order("resource_key", { ascending: true })
        .range(start, end)
        .abortSignal(AbortSignal.timeout(5_000)),
    );
    if (isMissingColumnError(checksResult.error, "latency_ms")) {
      checksResult = await readWindowRows<ArcStateCheckRow>((start, end) =>
        db.from(CHECKS)
          .select("resource_key, checked_at, http_status, arc_challenge, live_amount, live_payee, listed_payee, drift")
          .gte("checked_at", checksCutoff)
          .lte("checked_at", snapshotIso)
          .order("checked_at", { ascending: true })
          .order("resource_key", { ascending: true })
          .range(start, end)
          .abortSignal(AbortSignal.timeout(5_000)),
      );
    }
    if (checksResult.error) return null;

    const hasCheckLatencies = checksResult.rows.some(hasResponseLatency);

    let fallbackLatenciesMs: number[] = [];
    if (!hasCheckLatencies) {
      const obsResult = await readWindowRows<{ latency_ms: number | null }>((start, end) =>
        db.from(OBSERVATIONS)
          .select("latency_ms")
          .eq("network", ARC_MAINNET_NETWORK)
          .not("latency_ms", "is", null)
          .not("http_status", "is", null)
          .gte("probed_at", checksCutoff)
          .lte("probed_at", snapshotIso)
          .order("probed_at", { ascending: false })
          .range(start, end)
          .abortSignal(AbortSignal.timeout(4_000)),
      );
      if (!obsResult.error) {
        fallbackLatenciesMs = obsResult.rows
          .map((row) => row.latency_ms)
          .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
      }
    }

    let priorSnapshot: ArcStatePriorSnapshot | null = null;
    const priorResult = await db.from(SNAPSHOTS)
      .select("snapshot_month, snapshot_at, payload")
      .lt("snapshot_month", currentMonthStart)
      .order("snapshot_month", { ascending: false })
      .limit(1)
      .abortSignal(AbortSignal.timeout(3_000));
    if (!priorResult.error && Array.isArray(priorResult.data) && priorResult.data[0]) {
      priorSnapshot = priorResult.data[0] as ArcStatePriorSnapshot;
    }

    const baseline = priorSnapshot
      ? await readSincePriorBaseline(db, priorSnapshot, checksCutoff)
      : { baselineChecks: [], checksRetainedFrom: null };

    const hostnameByKey = await readHostnamesForPayeeDrift(db, checksResult.rows);

    return computeArcStateReport({
      snapshotAt: now,
      listings: listingsResult.rows,
      checks: checksResult.rows,
      fallbackLatenciesMs,
      priorSnapshot,
      hostnameByKey,
      baselineChecks: baseline.baselineChecks,
      checksRetainedFrom: baseline.checksRetainedFrom,
    });
  } catch {
    return null;
  }
}

export type SavedArcStateSnapshot = {
  /** False when the month already had a snapshot: nothing was written. */
  inserted: boolean;
  snapshotMonth: string;
  snapshotAt: string;
  listings: number;
  distinctHosts: number;
  checksInWindow: number;
};

/**
 * Stores the month's snapshot once and never overwrites it.
 *
 * The tables a snapshot is computed from do not keep their past: listings are
 * replaced when they change and checks older than 30 days are deleted. A
 * second write for the same month could not reproduce the first, only replace
 * it with different figures, so a month that already has a row keeps it.
 * Returns whether a row was inserted.
 */
export async function saveMonthlyArcStateSnapshot(report: ArcStateReport): Promise<SavedArcStateSnapshot> {
  const db = getByoaClient();
  const { data, error } = await db.from(SNAPSHOTS).upsert({
    snapshot_month: report.snapshotMonth,
    snapshot_at: report.snapshotAt,
    window_days: report.windows.checksDays,
    listings: report.overview.listings,
    distinct_hosts: report.overview.distinctHosts,
    checks_in_window: report.overview.checksInWindow,
    payload: { ...report, kind: "snapshot" },
  }, { onConflict: "snapshot_month", ignoreDuplicates: true })
    .select("snapshot_month")
    .abortSignal(AbortSignal.timeout(5_000));
  if (error) {
    throw new Error(`arc_state_snapshot_write_failed:${error.code ?? error.message}`);
  }
  return {
    inserted: Array.isArray(data) && data.length > 0,
    snapshotMonth: report.snapshotMonth,
    snapshotAt: report.snapshotAt,
    listings: report.overview.listings,
    distinctHosts: report.overview.distinctHosts,
    checksInWindow: report.overview.checksInWindow,
  };
}

export type ArcStateSnapshotArgs = { dryRun: boolean; at: Date | null };

/**
 * Reads scripts/snapshot-arc-state.mts arguments, and refuses --at with a
 * write. A past moment is recomputed from tables that changed since, so it
 * can only be printed (--dry-run), never stored as that month's snapshot.
 */
export function parseArcStateSnapshotArgs(argv: readonly string[]): ArcStateSnapshotArgs {
  const dryRun = argv.includes("--dry-run");
  if (argv.includes("--at")) {
    throw new Error("Pass the time as --at=<ISO timestamp>.");
  }
  const atArg = argv.find((arg) => arg.startsWith("--at="))?.slice("--at=".length);
  if (atArg === undefined) return { dryRun, at: null };
  const at = new Date(atArg);
  if (Number.isNaN(at.getTime())) {
    throw new Error(`Invalid --at timestamp: ${atArg}`);
  }
  if (!dryRun) {
    throw new Error("--at is allowed only with --dry-run: a past moment recomputed from today's tables is not that month's snapshot, so it is never written.");
  }
  return { dryRun, at };
}

/** A stored month, as YYYY-MM. */
export const ARC_STATE_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * A stored monthly snapshot, labelled as one. Snapshots written before the
 * label existed carry neither kind nor computedAt; they are filled from the
 * row, so a reader can always tell a stored month from the live figures.
 * Returns null when the month has no snapshot, and throws when the store
 * cannot be read.
 */
export async function readArcStateSnapshot(month: string): Promise<ArcStateReport | null> {
  if (!ARC_STATE_MONTH_PATTERN.test(month)) return null;
  const { data, error } = await getByoaClient().from(SNAPSHOTS)
    .select("snapshot_month, snapshot_at, payload")
    .eq("snapshot_month", `${month}-01`)
    .limit(1)
    .abortSignal(AbortSignal.timeout(3_000));
  if (error) throw new Error(`arc_state_snapshot_read_failed:${error.code ?? error.message}`);
  const row = Array.isArray(data) ? data[0] as { snapshot_month: string; snapshot_at: string; payload: Partial<ArcStateReport> } | undefined : undefined;
  if (!row || !row.payload || typeof row.payload !== "object") return null;
  return labelStoredSnapshot(row);
}

/** Exported for tests: what a stored row is served as. */
export function labelStoredSnapshot(row: { snapshot_month: string; snapshot_at: string; payload: Partial<ArcStateReport> }): ArcStateReport {
  const snapshotAt = row.payload.snapshotAt ?? new Date(row.snapshot_at).toISOString();
  return {
    ...row.payload,
    kind: "snapshot",
    computedAt: row.payload.computedAt ?? snapshotAt,
    snapshotMonth: row.payload.snapshotMonth ?? row.snapshot_month,
    snapshotAt,
  } as ArcStateReport;
}

/** The 7-day index figures served beside the report, with their window. */
export type ArcStateIndex7d = {
  windowDays: 7;
  asOf: string;
  listings: number;
  hosts: number;
  checks: number;
  arcChallengeChecks: number;
  arcChallengeRate: number | null;
  checkedEndpoints: number;
  checkedHosts: number;
  /** True when a window read stopped at the row cap: the counts are then lower bounds. */
  truncated: boolean;
};

/** What /state and /state.json both serve: the same shape from the same function, each copy recomputed every 10 minutes, so the two can be a few minutes apart. */
export type ArcStatePayload = ArcStateReport & { index7d: ArcStateIndex7d | null };

export function index7dFromSummary(summary: ArcOfferIndexSummary | null): ArcStateIndex7d | null {
  if (!summary) return null;
  return {
    windowDays: 7,
    asOf: summary.asOf,
    listings: summary.listings,
    hosts: summary.hosts,
    checks: summary.checks7d,
    arcChallengeChecks: summary.arcChallengeChecks7d,
    arcChallengeRate: summary.arcChallengeRate7d,
    checkedEndpoints: summary.checkedEndpoints7d,
    checkedHosts: summary.checkedHosts7d,
    truncated: summary.truncated === true,
  };
}

