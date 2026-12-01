/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { NextResponse, type NextRequest } from "next/server.js";
import { getAddress, zeroAddress } from "viem";
import { BRAND } from "../../brand.ts";
import {
  selectMarketplaceCounterparty,
  validateMarketplaceSelectionRequest,
  type MarketplaceSelection,
} from "../../counterparty-selection/marketplace.ts";
import { CounterpartySelectionError } from "../../counterparty-selection/service.ts";
import { ARC_MAINNET_NETWORK } from "./arc-mainnet.ts";
import { ARC_MAINNET_USDC_ADDRESS } from "../../wallet/arc.ts";
import { buildCircleRecipientAllowlistCommand } from "./circle-policy.ts";
import { attesterConfigured } from "./clearance-ledger.ts";
import { readJsonBody, trustApiError, TRUST_API_HEADERS } from "./http.ts";
import { loadEndpointObservations, summariseEndpointHistory, type EndpointHistory } from "./observations.ts";
import { normalizeResourceUrl, parseProbeMethod, resourceKeyFor, TrustApiError } from "./resource.ts";
import type { TrustApiRail } from "./seller.ts";
import { loadListedPayees, loadSavedCheckPayees } from "./verdict.ts";

/**
 * What `history` and `select` answer, on either rail.
 *
 * Each has a check the seller runs before any money moves. x402 has no refund,
 * so a request that cannot be served must be refused while it is still
 * unpaid. Both used to be refused only after settlement, and a `select` that
 * followed its own published schema was one of them.
 */

export function checkHistoryRequest(body: Record<string, unknown>) {
  const resource = normalizeResourceUrl(body.resource);
  const method = parseProbeMethod(body.method);
  return { resource, method, resourceKey: resourceKeyFor(method, resource) };
}

/** The payment option `history` reads on each rail. On Arc mainnet it is Arc
 *  USDC only: the archive also holds what other networks' offers said, and a
 *  Base payee next to an Arc payee is not a payee change. */
export function historyPaymentOption(rail: TrustApiRail): { network: string; asset: string } | undefined {
  return rail === "arc" ? { network: ARC_MAINNET_NETWORK, asset: ARC_MAINNET_USDC_ADDRESS } : undefined;
}

type ObservationLoader = typeof loadEndpointObservations;

export async function answerHistory(
  request: NextRequest,
  rail: TrustApiRail = "testnets",
  deps: { loadObservations?: ObservationLoader } = {},
): Promise<NextResponse> {
  try {
    const { resource, method, resourceKey } = checkHistoryRequest(await readJsonBody(request));

    const load = deps.loadObservations ?? loadEndpointObservations;
    const rows = await load(resourceKey, undefined, historyPaymentOption(rail));
    return NextResponse.json(historyAnswer({ resource, method, resourceKey }, summariseEndpointHistory(resourceKey, rows)), { headers: TRUST_API_HEADERS });
  } catch (error) {
    return trustApiError(error);
  }
}

/** What `history` answers, kept apart from the route so a test can hold it to the published schema. */
export function historyAnswer(request: { resource: string; method: string; resourceKey: string }, history: EndpointHistory) {
  const { resource, method, resourceKey } = request;
  return {
    resource,
    resourceKey,
    method,
    observations: history.observations,
    firstObservedAt: history.firstObservedAt,
    lastObservedAt: history.lastObservedAt,
    // Stated rather than implied: below ten observations the quality engine
    // refuses to score, and so does this response.
    statisticalEvidenceAvailable: history.statisticalEvidenceAvailable,
    availability: {
      uptimePercent: history.metrics.uptimePercent,
      validResponsePercent: history.metrics.validResponsePercent,
    },
    latencyMs: {
      p50: history.metrics.latencyP50Ms,
      p95: history.metrics.latencyP95Ms,
      max: history.metrics.latencyMaxMs,
    },
    /* Null when no challenge ever stated a price. The quality engine reports 0
       for a price it never saw, and this answered "free" for an endpoint that
       charges per request. */
    priceUsdc: history.priceQuotes > 0
      ? {
        min: history.metrics.quotedPriceMinUsdc,
        median: history.metrics.quotedPriceMedianUsdc,
        max: history.metrics.quotedPriceMaxUsdc,
      }
      : null,
    quality: {
      status: history.quality.status,
      confidenceLevel: history.quality.confidenceLevel,
      overallScore: history.quality.overallScore,
    },
    payee: {
      current: history.payToNow,
      stableSince: history.payToStableSince,
      distinctSeen: history.distinctPayTos,
    },
    changes: history.changes,
    note: history.observations === 0
      ? `${BRAND.name} has no observations of this endpoint yet. Ask for a verdict first - that probe is free and it is what starts the record.`
      : history.priceQuotes === 0 && history.zeroQuotes > 0
        ? "This endpoint prices each request: asked for nothing, it quotes 0 USDC. The price of a real request is in the challenge that request receives."
        : undefined,
  };
}

/**
 * `select`'s request, as the selection engine takes it.
 * - `requesterWallet` belongs to the Trust API, not to the engine. Passed on,
 *   it made the engine refuse the whole request.
 * - An engine refusal becomes the Trust API's own 400, with its code. It used
 *   to surface as "cannot answer right now".
 * - On Arc mainnet the search defaults to Arc.
 */
export function checkSelectRequest(body: Record<string, unknown>, rail: TrustApiRail) {
  const { requesterWallet, ...fields } = body;
  if (rail === "testnets" && typeof requesterWallet === "string") {
    try {
      getAddress(requesterWallet);
    } catch {
      throw new TrustApiError("requester_wallet_invalid", 400, "`requesterWallet` must be an EVM address.");
    }
  }
  try {
    return validateMarketplaceSelectionRequest(
      rail === "arc" && fields.network === undefined ? { ...fields, network: ARC_MAINNET_NETWORK } : fields,
    );
  } catch (error) {
    if (error instanceof CounterpartySelectionError) {
      throw new TrustApiError(error.code, error.status, `The selection request was refused: ${error.code}.`);
    }
    throw error;
  }
}

export async function answerSelect(request: NextRequest, payer: string | null, rail: TrustApiRail): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const onArc = rail === "arc";
    const wallet = payer ?? (!onArc && typeof body.requesterWallet === "string" ? body.requesterWallet : null);

    let requesterWallet: `0x${string}`;
    try {
      requesterWallet = wallet ? getAddress(wallet) : zeroAddress;
    } catch {
      throw new TrustApiError("requester_wallet_invalid", 400, "`requesterWallet` must be an EVM address.");
    }

    const selection = await selectMarketplaceCounterparty({
      request: checkSelectRequest(body, rail),
      tenant: {
        tenantKey: `x402:${requesterWallet.toLowerCase()}`,
        requesterWallet,
      },
      // A clearance names the wallet it authorizes. Without a payer there is
      // nobody to authorize, so the ranking is returned unsigned rather than
      // signed to nobody. On Arc mainnet there is no TrustGate to verify one.
      issueClearance: !onArc && requesterWallet !== zeroAddress && attesterConfigured(),
    });

    const excludedPayees = onArc ? await payeesMovedSinceSavedCheck(selection) : undefined;
    return NextResponse.json(
      selectAnswer(selection, { onArc, unsigned: requesterWallet === zeroAddress }, excludedPayees),
      { headers: TRUST_API_HEADERS },
    );
  } catch (error) {
    return trustApiError(error);
  }
}

type SavedPayeeLoader = (resourceKeys: readonly string[]) => Promise<Map<string, string> | null>;

/**
 * The keys a candidate's saved checks can be stored under: the normalized
 * resource the verdict keys it by, and the URL as the Arc index keys it
 * (with its trailing slash kept).
 */
export function savedCheckKeysFor(resource: string, method: string): string[] {
  if (method !== "GET" && method !== "POST") return [];
  const keys = new Set<string>();
  try {
    keys.add(resourceKeyFor(method, normalizeResourceUrl(resource)));
  } catch {
    /* Not a resource the verdict keys; the index form below may still be. */
  }
  try {
    const url = new URL(resource);
    url.hash = "";
    keys.add(resourceKeyFor(method, url.href));
  } catch {
    /* Not a URL: no saved check can exist for it. */
  }
  return [...keys];
}

/**
 * The Arc payees to keep out of the recipient allowlist: those the free
 * preflight blocks against its own references. That is an endpoint whose
 * listing in Veyra's Arc index (arc_offer_index) names another payee
 * (payto_differs_from_catalog), or whose last saved check saw it paying
 * someone else (payto_differs_from_last_check). Circle's catalogue and the
 * live 402 can both have moved to a new wallet; Veyra's own listing and saved
 * check are what still name the old one. A listing or check under either key
 * of the candidate (see savedCheckKeysFor) that names another payee excludes
 * it. When either reference cannot be read, every candidate payee is left
 * out: an allowlist is a standing permission, so it fails closed. A candidate
 * with no listing and no saved check stays in, as the verdict reports
 * no_catalog_reference and no_saved_check.
 */
export async function payeesMovedSinceSavedCheck(
  selection: MarketplaceSelection,
  load: SavedPayeeLoader = loadSavedCheckPayees,
  loadListings: SavedPayeeLoader = loadListedPayees,
): Promise<Set<string>> {
  const candidates = selection.candidates
    .filter((candidate) => candidate.marketplace.network.toLowerCase() === ARC_MAINNET_NETWORK)
    .map((candidate) => ({
      payee: candidate.marketplace.payTo.toLowerCase(),
      keys: savedCheckKeysFor(candidate.marketplace.resource, candidate.marketplace.method),
    }));
  const excluded = new Set<string>();
  if (candidates.length === 0) return excluded;
  const allKeys = candidates.flatMap((candidate) => candidate.keys);
  const [saved, listed] = await Promise.all([
    load(allKeys).catch(() => null),
    loadListings(allKeys).catch(() => null),
  ]);
  for (const { payee, keys } of candidates) {
    const namesAnother = (references: Map<string, string>) =>
      keys.some((key) => references.has(key) && references.get(key) !== payee);
    if (saved === null || listed === null || namesAnother(saved) || namesAnother(listed)) excluded.add(payee);
  }
  return excluded;
}

/**
 * What `select` answers, kept apart from the route so a test can hold it to the published schema.
 * `excludedPayees` (lowercase) are left out of the allowlist; see payeesMovedSinceSavedCheck.
 * A candidate whose live 402 holds more than one Arc offer, or one that cannot
 * be read, is left out too (probe.arcOffers), as the free preflight blocks it.
 */
export function selectAnswer(
  selection: MarketplaceSelection,
  context: { onArc: boolean; unsigned: boolean },
  excludedPayees?: ReadonlySet<string>,
) {
  const circlePolicyCommand = context.onArc
    ? buildCircleRecipientAllowlistCommand(
        selection.candidates
          .filter((candidate) =>
            candidate.probe.reachable
            && candidate.probe.respondedWith402
            && candidate.probe.criticalFailure === null
            && !candidate.probe.catalogDrift.includes("payto_changed")
            && candidate.marketplace.network.toLowerCase() === ARC_MAINNET_NETWORK
            && candidate.marketplace.priceUsdc <= selection.requestedBudgetUsdc
            // The free preflight blocks a 402 that holds another Arc offer, or one it cannot read.
            && !(candidate.probe.arcOffers && (candidate.probe.arcOffers.distinct > 1 || candidate.probe.arcOffers.unreadable > 0))
            && !excludedPayees?.has(candidate.marketplace.payTo.toLowerCase()),
          )
          .map((candidate) => candidate.marketplace.payTo),
      )
    : undefined;

  return {
    selection,
    ...(circlePolicyCommand !== undefined ? { circlePolicyCommand } : {}),
    note: context.onArc
      ? "No clearance is signed on Arc mainnet: the TrustGate that verifies one exists on Arc Testnet only."
      : context.unsigned
        ? "No payer wallet was identified, so this selection is unsigned. Pay from the wallet that will spend, or send `requesterWallet`, to receive a clearance."
        : undefined,
  };
}
