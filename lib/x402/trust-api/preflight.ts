/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { isAddress, zeroAddress } from "viem";
import { BRAND } from "../../brand.ts";
import { ARC_MAINNET_CHAIN_ID, ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../../wallet/arc.ts";
import { isUsdcAsset } from "../usdc-assets.ts";

/**
 * Every condition a preflight evaluates, in the fixed order `checks` uses.
 *
 * arc_mainnet_usdc_missing (as tightened for veyra-trust-guard 0.2.0):
 * - It trips when no Arc mainnet USDC "exact" offer with a readable payee,
 *   amount and window could be scored, and also when the challenge an x402
 *   client reads in a live 402 (the PAYMENT-REQUIRED header when there is
 *   one, else the body, as @x402/core reads it) does not declare x402Version
 *   as the number 2. x402 v1 names its networks and has no name for Arc
 *   mainnet, so no x402 v1 client signs the Arc accept, only another
 *   network's accept beside it, which was not evaluated. The detail says so,
 *   meta.challenge is "not_x402_v2", and the later checks still measure the
 *   Arc accept that was read.
 * - Other networks in an x402 v2 challenge do not block on their own. When
 *   the first accept a client registered for every eip155 network signs there
 *   (the first "exact" accept whose network reads "eip155:...") is not the
 *   evaluated offer, the note offer_not_first names it: such a client pays
 *   that accept, so pay only `offer`, from a client restricted to eip155:5042
 *   or through veyra-trust-guard, which releases only `offer`. When a positive
 *   caller budget is set, over_budget also trips if that first accept exceeds
 *   the budget or uses an asset that is not a known USDC contract for its
 *   chain (so its cost cannot be verified against the budget).
 *
 * multiple_arc_offers (contract v1, as tightened for veyra-trust-guard 0.2.0):
 * - An Arc offer is every accept whose network, trimmed and lowercased, is Arc
 *   mainnet: "eip155:5042", or any "eip155:<n>" whose n parses to 5042 the way
 *   the @x402/evm client reads it (@x402/evm 2.6.0 has no v1 name for Arc
 *   mainnet). A network written as a list counts as the text a JavaScript
 *   client coerces it to (["eip155:5042"] reads "eip155:5042", at any nesting
 *   depth), though such an accept is never the one scored. Offers are read
 *   from the PAYMENT-REQUIRED header and the JSON body together, in the first
 *   read and in the scored probe: an x402 v2 client reads the header, a v1
 *   client the body. Scheme, asset, amount notation and address checksum do
 *   not decide whether an accept counts, and the accept that was scored
 *   always counts.
 * - Each offer is keyed by lowercased payTo, lowercased asset, scheme and
 *   amount (plain decimal normalised, anything else kept as written). More than
 *   one distinct key trips the check, and the detail names the offers.
 * - An Arc accept whose payee, amount or window cannot be read is never
 *   dropped. That covers a missing amount, an amount that is not a string or
 *   number, a payee that is not a 20-byte hex address, amount and
 *   maxAmountRequired that state different figures (a v2 client signs one, a
 *   v1 client the other), and a maxTimeoutSeconds that is not a whole number of
 *   seconds above 0 written as a JSON number (a client adds it to the current
 *   time; written as text it is joined instead, and the window signed is not
 *   the one read). It trips multiple_arc_offers, even when it is the only Arc
 *   accept, and so does a PAYMENT-REQUIRED header or body that cannot be read
 *   as a challenge. Alone, such an accept is never scored either: the verdict
 *   is then a 422 arc_mainnet_not_offered refusal that names it.
 *   multiple_arc_offers was chosen over challenge_unparseable because the
 *   accept that was read is still evaluated: the later checks keep their
 *   measurements instead of reading "precondition failed", and the detail
 *   names what could not be read.
 * - `offer` stays the single Arc mainnet USDC "exact" accept with a plain
 *   decimal amount and a readable window that was scored. When an accept
 *   states two figures it is priced at the larger, never the smaller.
 */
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

export type PreflightBlockingCode = typeof PREFLIGHT_BLOCKING_CODES[number];

export type PreflightNoteCode =
  | "missing_input_schema"
  | "missing_output_schema"
  | "provider_undocumented"
  | "price_changed"
  | "no_reputation_data"
  | "no_catalog_reference"
  | "no_saved_check"
  | "reference_unavailable"
  | "price_not_quoted"
  | "offer_not_first";

export type PreflightSignal = {
  code: PreflightBlockingCode | PreflightNoteCode;
  detail: string;
  meta?: Record<string, string | number | null>;
};

export type PreflightCheckStatus = "clear" | "tripped" | "not_reported";

export type PreflightNotReportedReason =
  /** The resource has no catalogue row with a listed payee. */
  | "no_catalog_reference"
  /** No saved Veyra check (arc_offer_checks) saw a live payee. */
  | "no_saved_check"
  /** The reference lookup errored or timed out. */
  | "reference_unavailable"
  /** An earlier condition tripped, so this one could not be measured. */
  | "precondition_failed"
  /** The empty probe was quoted 0: the endpoint prices each request. */
  | "price_unknown"
  /** Testnet clearance scope: the Arc mainnet comparison does not apply. */
  | "not_applicable";

export type PreflightReferenceSource =
  | "arc_offer_index"
  | "arc_offer_checks"
  | "x402_endpoint_observations"
  | "caller_budget"
  | "arc_mainnet";

export type PreflightCheck = {
  code: PreflightBlockingCode;
  /** tripped if and only if the code appears in `blocking`. */
  status: PreflightCheckStatus;
  /** Present if and only if status is not_reported. */
  reason?: PreflightNotReportedReason;
  /** The live value that was compared. Addresses lowercased, USDC as a 6-dp string. */
  measured?: string | number | null;
  reference?: { source: PreflightReferenceSource; value: string | number; observedAt?: string | null };
  /** The blocking signal's text when tripped. */
  detail?: string;
};

/** The exact accept a preflight evaluated. Addresses are lowercased. */
export type PreflightOffer = {
  scheme: string;
  network: string;
  asset: string;
  payTo: string;
  amountAtomic: string;
  maxTimeoutSeconds: number | null;
};

export type VerdictPreflight = {
  result: "block" | "pass";
  blocking: PreflightSignal[];
  notes: PreflightSignal[];
  /** One entry per PREFLIGHT_BLOCKING_CODES, in that order. */
  checks: PreflightCheck[];
  summary: { total: number; tripped: number; clear: number; notReported: number };
  /** The exact accept that was evaluated; null on refusals. */
  offer: PreflightOffer | null;
  meaning: string;
  evaluatedAt: string;
};

export const PREFLIGHT_PASS_DISCLAIMER =
  "pass means no concrete reason not to pay was found. It is not an endorsement of the seller and does not test delivery after payment. Veyra never pays and never holds funds; payment happens in your own x402 client under your own rules.";

/** What Veyra knows about one payee reference, including that it could not tell. */
export type PreflightRefState = {
  status: "found" | "absent" | "error";
  payTo?: string | null;
  priceUsdc?: number | null;
  observedAt?: string | null;
  source: PreflightReferenceSource;
};

export type PreflightScope = "public_arc" | "testnet_clearance";

export type BuildPreflightInput = {
  probe: {
    reachable: boolean;
    respondedWith402: boolean;
    challengeParseable: boolean;
    criticalFailure: string | null;
    failedChecks: ReadonlyArray<string>;
    httpStatus?: number | null;
    latencyMs?: number | null;
    integrityScore?: number | null;
    challengeTransport?: string | null;
  };
  network: string | null;
  livePayTo: string | null;
  priceUsdc: number | null;
  priceUnknown: boolean;
  budgetUsdc: number;
  /** Payee references. When omitted, the legacy fields below are mapped onto them. */
  references?: { catalog: PreflightRefState; lastCheck: PreflightRefState };
  /** Every Arc mainnet accept seen in the live 402 reads (see PREFLIGHT_BLOCKING_CODES). */
  arcOffers?: ReadonlyArray<ArcOfferInput>;
  offer?: PreflightOffer | null;
  /**
   * Set when the challenge an x402 client reads (the PAYMENT-REQUIRED header,
   * else the body) does not declare x402Version 2: no client signs its Arc
   * accept as evaluated. Trips arc_mainnet_usdc_missing with this text; the
   * Arc accept that was read is still measured by the later checks.
   */
  clientVersionProblem?: string | null;
  /**
   * The first accept a client registered for every eip155 network signs in
   * that challenge, when it is not `offer`. Adds the offer_not_first note, and
   * informs over_budget when a caller budget applies.
   */
  otherAcceptFirst?: {
    network: string | null;
    asset?: string | null;
    payTo: string | null;
    amountAtomic: string | null;
  } | null;
  scope?: PreflightScope;
  evaluatedAt?: string;
  /** @deprecated Use references.catalog. */
  catalogPayTo?: string | null;
  /** @deprecated Use references.lastCheck. */
  lastCheckPayTo?: string | null;
  lastCheckPriceUsdc?: number | null;
  /** @deprecated Use references.lastCheck. Veyra's routes never set it: no
   *  endpoint observation is a payee reference (see loadArcIndexReference). */
  lastObservationPayTo?: string | null;
  /** Used only for the price_changed note when no saved check has a price. */
  lastObservationPriceUsdc?: number | null;
  reasons: ReadonlyArray<string>;
  statisticalEvidenceAvailable: boolean;
};

const DETAIL = {
  endpoint_unreachable: "Endpoint did not respond to the probe request.",
  no_402_response: "Endpoint did not respond with HTTP 402 Payment Required.",
  challenge_unparseable: "HTTP 402 challenge could not be parsed as a valid x402 offer.",
  arc_mainnet_usdc_missing: "No valid Arc mainnet (eip155:5042) USDC payment option is present.",
} as const;

function validNonZeroAddress(address: string | null | undefined): string | null {
  if (!address || !isAddress(address)) return null;
  const lower = address.toLowerCase();
  return lower === zeroAddress ? null : lower;
}

function normalizeAtomic(amount: string): string {
  const raw = String(amount ?? "").trim();
  return /^\d{1,78}$/.test(raw) ? BigInt(raw).toString() : raw;
}

function parseEip155ChainId(network: string | null | undefined): number | null {
  if (typeof network !== "string") return null;
  const match = /^eip155:(\d{1,12})$/.exec(network.trim().toLowerCase());
  if (!match) return null;
  const chainId = Number(match[1]);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

function exceedsUsdcBudgetAtomic(amountAtomic: string, budgetUsdc: number): boolean {
  const atomic = BigInt(amountAtomic);
  if (atomic > BigInt(Number.MAX_SAFE_INTEGER)) return true;
  return Number(atomic) / 1_000_000 > budgetUsdc;
}

/**
 * One Arc mainnet accept in a live 402. Callers that pass only payTo and
 * amountAtomic describe an Arc USDC "exact" accept.
 */
export type ArcOfferInput = {
  payTo: string;
  amountAtomic: string;
  /** Lowercased asset address. Defaults to Arc USDC. */
  asset?: string;
  /** Defaults to "exact". */
  scheme?: string;
  /**
   * Set when the payee or amount could not be read: a clause naming what, such
   * as "an Arc accept to 0x… that states no amount". Such an offer always trips
   * multiple_arc_offers.
   */
  unreadable?: string;
};

export type DistinctArcOffer = {
  payTo: string;
  amountAtomic: string;
  asset: string;
  scheme: string;
  unreadable?: string;
};

/** Distinct Arc offers by lowercased payee, lowercased asset, scheme and amount. */
export function distinctArcOffers(offers: ReadonlyArray<ArcOfferInput>): DistinctArcOffer[] {
  const seen = new Map<string, DistinctArcOffer>();
  for (const offer of offers) {
    const payTo = String(offer.payTo ?? "").trim().toLowerCase();
    const asset = String(offer.asset ?? ARC_MAINNET_USDC_ADDRESS).trim().toLowerCase();
    const scheme = String(offer.scheme ?? "exact").trim().toLowerCase();
    const amountAtomic = normalizeAtomic(offer.amountAtomic);
    const unreadable = typeof offer.unreadable === "string" && offer.unreadable ? offer.unreadable : undefined;
    const key = JSON.stringify([payTo, asset, scheme, amountAtomic, unreadable ?? null]);
    if (!seen.has(key)) seen.set(key, { payTo, amountAtomic, asset, scheme, ...(unreadable ? { unreadable } : {}) });
  }
  return [...seen.values()];
}

/** Seller-supplied text, made printable and short. Callers quote only text of a known shape. */
function clipped(value: string, max: number): string {
  const printable = value.replace(/[^\x20-\x7e]/g, "?");
  return printable.length > max ? `${printable.slice(0, max)}…` : printable;
}

/** How many offers a detail names before it only counts the rest. */
const NAMED_OFFERS_LIMIT = 12;

/*
 * Answers reach agents' context, so seller-written values are quoted only when
 * they have the shape of what they claim to be: an amount written like a
 * number, an asset written as an address, a scheme written as a short name.
 */
function describeArcOffer(offer: DistinctArcOffer): string {
  if (offer.unreadable) return clipped(offer.unreadable, 200);
  const amount = /^\d+$/.test(offer.amountAtomic)
    ? `${clipped(offer.amountAtomic, 40)} atomic`
    : /^[+-]?(0[xob])?[0-9a-f_.+-]{1,32}$/i.test(offer.amountAtomic)
      ? `"${offer.amountAtomic}" (not plain decimal) atomic`
      : "an amount written as text, not as a number, in";
  const unit = offer.asset === ARC_MAINNET_USDC_ADDRESS
    ? "USDC"
    : /^0x[0-9a-f]{40}$/.test(offer.asset) ? `units of ${offer.asset}` : "units of an asset that is not an address";
  const scheme = offer.scheme === "exact"
    ? ""
    : /^[a-z0-9_-]{1,24}$/.test(offer.scheme) ? ` under scheme "${offer.scheme}"` : " under an unnamed scheme";
  const payee = /^0x[0-9a-f]{40}$/.test(offer.payTo) ? offer.payTo : "a payee that is not an address";
  return `${payee} for ${amount} ${unit}${scheme}`;
}

/** Names the offers, up to a limit, so seller-written text cannot swell the answer. */
function describeArcOffers(offers: ReadonlyArray<DistinctArcOffer>): string {
  const named = offers.slice(0, NAMED_OFFERS_LIMIT).map(describeArcOffer);
  const rest = offers.length - named.length;
  return rest > 0 ? `${named.join("; ")}; and ${rest} more` : named.join("; ");
}

function legacyReferences(input: BuildPreflightInput): { catalog: PreflightRefState; lastCheck: PreflightRefState } {
  const catalogPayTo = validNonZeroAddress(input.catalogPayTo);
  const lastCheckPayTo = validNonZeroAddress(input.lastCheckPayTo);
  const lastObservationPayTo = validNonZeroAddress(input.lastObservationPayTo);
  return {
    catalog: catalogPayTo
      ? { status: "found", payTo: catalogPayTo, source: "arc_offer_index" }
      : { status: "absent", source: "arc_offer_index" },
    lastCheck: lastCheckPayTo
      ? { status: "found", payTo: lastCheckPayTo, priceUsdc: input.lastCheckPriceUsdc ?? null, source: "arc_offer_checks" }
      : lastObservationPayTo
        ? {
            status: "found",
            payTo: lastObservationPayTo,
            priceUsdc: input.lastObservationPriceUsdc ?? null,
            source: "x402_endpoint_observations",
          }
        : { status: "absent", source: "arc_offer_checks" },
  };
}

function finish(input: {
  checks: PreflightCheck[];
  blocking: PreflightSignal[];
  notes: PreflightSignal[];
  offer: PreflightOffer | null;
  evaluatedAt: string;
}): VerdictPreflight {
  const summary = {
    total: input.checks.length,
    tripped: input.checks.filter((check) => check.status === "tripped").length,
    clear: input.checks.filter((check) => check.status === "clear").length,
    notReported: input.checks.filter((check) => check.status === "not_reported").length,
  };
  return {
    result: summary.tripped > 0 ? "block" : "pass",
    blocking: input.blocking,
    notes: input.notes,
    checks: input.checks,
    summary,
    offer: input.offer,
    meaning: PREFLIGHT_PASS_DISCLAIMER,
    evaluatedAt: input.evaluatedAt,
  };
}

type CheckExtra = Pick<PreflightCheck, "measured" | "reference">;

/** Collects checks in contract order and keeps `blocking` in step with them. */
class CheckSheet {
  private readonly checks = new Map<PreflightBlockingCode, PreflightCheck>();
  private readonly signals = new Map<PreflightBlockingCode, PreflightSignal>();

  clear(code: PreflightBlockingCode, extra: CheckExtra = {}) {
    this.checks.set(code, { code, status: "clear", ...defined(extra) });
  }

  trip(signal: PreflightSignal & { code: PreflightBlockingCode }, extra: CheckExtra = {}) {
    this.signals.set(signal.code, signal);
    this.checks.set(signal.code, { code: signal.code, status: "tripped", ...defined(extra), detail: signal.detail });
  }

  skip(code: PreflightBlockingCode, reason: PreflightNotReportedReason, extra: CheckExtra = {}) {
    this.checks.set(code, { code, status: "not_reported", reason, ...defined(extra) });
  }

  ordered(): { checks: PreflightCheck[]; blocking: PreflightSignal[] } {
    const checks = PREFLIGHT_BLOCKING_CODES.map((code): PreflightCheck =>
      this.checks.get(code) ?? { code, status: "not_reported", reason: "precondition_failed" });
    const blocking = PREFLIGHT_BLOCKING_CODES.flatMap((code) => {
      const signal = this.signals.get(code);
      return signal && this.checks.get(code)?.status === "tripped" ? [signal] : [];
    });
    return { checks, blocking };
  }
}

function defined(extra: CheckExtra): CheckExtra {
  const out: CheckExtra = {};
  if (extra.measured !== undefined) out.measured = extra.measured;
  if (extra.reference !== undefined) out.reference = extra.reference;
  return out;
}

const STAGE_CRITICAL_IDS = new Set(["endpoint_reachable", "x402_challenge_returned", "challenge_parseable"]);

export function buildVerdictPreflight(input: BuildPreflightInput): VerdictPreflight {
  const sheet = new CheckSheet();
  const notes: PreflightSignal[] = [];
  const testnet = (input.scope ?? "public_arc") === "testnet_clearance";
  const references = input.references ?? legacyReferences(input);
  const livePayTo = validNonZeroAddress(input.livePayTo);
  const { probe } = input;

  /* The three stages of reading a challenge. Once one fails, the conditions
     after it were not measured, and the answer says so instead of "clear". */
  let stageFailed = false;
  if (!probe.reachable) {
    sheet.trip({ code: "endpoint_unreachable", detail: DETAIL.endpoint_unreachable });
    stageFailed = true;
  } else {
    const status = probe.httpStatus ?? null;
    const latency = probe.latencyMs ?? null;
    sheet.clear("endpoint_unreachable", status === null ? {} : {
      measured: latency === null ? `HTTP ${status}` : `HTTP ${status} in ${latency} ms`,
    });
  }

  if (stageFailed) {
    sheet.skip("no_402_response", "precondition_failed");
  } else if (!probe.respondedWith402) {
    sheet.trip({ code: "no_402_response", detail: DETAIL.no_402_response }, { measured: probe.httpStatus ?? null });
    stageFailed = true;
  } else {
    sheet.clear("no_402_response", { measured: 402 });
  }

  if (stageFailed) {
    sheet.skip("challenge_unparseable", "precondition_failed");
  } else if (!probe.challengeParseable) {
    sheet.trip({ code: "challenge_unparseable", detail: DETAIL.challenge_unparseable });
    stageFailed = true;
  } else {
    const transport = probe.challengeTransport === "payment_required_header"
      ? "x402 v2"
      : probe.challengeTransport === "response_body" ? "x402 response body" : null;
    const integrity = typeof probe.integrityScore === "number" ? `integrity ${probe.integrityScore}/100` : null;
    const measured = [transport, integrity].filter(Boolean).join(", ");
    sheet.clear("challenge_unparseable", measured ? { measured } : {});
  }

  if (stageFailed && (!probe.criticalFailure || STAGE_CRITICAL_IDS.has(probe.criticalFailure))) {
    sheet.skip("critical_failure", "precondition_failed");
  } else if (probe.criticalFailure) {
    sheet.trip({
      code: "critical_failure",
      detail: `Critical probe failure: ${probe.criticalFailure}.`,
      meta: { criticalFailure: probe.criticalFailure },
    }, { measured: probe.criticalFailure });
  } else {
    sheet.clear("critical_failure");
  }

  const arcReference = { source: "arc_mainnet" as const, value: ARC_MAINNET_USDC_ADDRESS };
  let arcMissing = false;
  if (testnet) {
    sheet.skip("arc_mainnet_usdc_missing", "not_applicable", { measured: input.network ?? null });
  } else if (stageFailed) {
    sheet.skip("arc_mainnet_usdc_missing", "precondition_failed");
  } else if (input.network?.toLowerCase() !== ARC_MAINNET_NETWORK || livePayTo === null) {
    sheet.trip({
      code: "arc_mainnet_usdc_missing",
      detail: DETAIL.arc_mainnet_usdc_missing,
      meta: { network: input.network ?? null },
    }, { measured: input.network ?? null, reference: arcReference });
    arcMissing = true;
  } else if (input.clientVersionProblem) {
    /* The Arc accept was read, so the checks after this one keep measuring it. */
    sheet.trip({
      code: "arc_mainnet_usdc_missing",
      detail: `${DETAIL.arc_mainnet_usdc_missing} ${input.clientVersionProblem}`,
      meta: { network: ARC_MAINNET_NETWORK, challenge: "not_x402_v2" },
    }, { measured: ARC_MAINNET_NETWORK, reference: arcReference });
  } else {
    sheet.clear("arc_mainnet_usdc_missing", { measured: ARC_MAINNET_NETWORK, reference: arcReference });
  }

  if (testnet) {
    sheet.skip("multiple_arc_offers", "not_applicable");
  } else if (stageFailed || arcMissing) {
    sheet.skip("multiple_arc_offers", "precondition_failed");
  } else {
    const offers = distinctArcOffers(input.arcOffers ?? [{
      payTo: livePayTo!,
      amountAtomic: input.offer?.amountAtomic ?? String(Math.round((input.priceUsdc ?? 0) * 1e6)),
    }]);
    /* An offer that cannot be read blocks even alone: a client could still sign it. */
    const unreadable = offers.filter((offer) => offer.unreadable !== undefined).length;
    if (offers.length > 1 || unreadable > 0) {
      const payees = [...new Set(offers.map((offer) => offer.payTo).filter((payTo) => /^0x[0-9a-f]{40}$/.test(payTo)))]
        .slice(0, NAMED_OFFERS_LIMIT);
      const listed = describeArcOffers(offers);
      const detail = unreadable === 0
        ? `The live 402 offers ${offers.length} different Arc mainnet payment options (${listed}). A client could sign any of them, so no single offer can be checked.`
        : offers.length === 1
          ? `The live 402 holds an Arc mainnet offer ${BRAND.name} cannot read: ${listed}. A client could still sign it, so no single offer can be checked.`
          : `The live 402 holds ${offers.length} Arc mainnet payment options, and ${BRAND.name} cannot read ${unreadable === 1 ? "one of them" : `${unreadable} of them`} (${listed}). A client could sign any of them, so no single offer can be checked.`;
      sheet.trip({
        code: "multiple_arc_offers",
        detail,
        meta: { offers: offers.length, payees: payees.join(","), ...(unreadable > 0 ? { unreadable } : {}) },
      }, { measured: offers.length });
    } else {
      sheet.clear("multiple_arc_offers", { measured: offers.length });
    }
  }

  const budgetReference = { source: "caller_budget" as const, value: input.budgetUsdc.toFixed(6) };
  const priceUnknown = input.priceUnknown || input.priceUsdc === null;

  let otherFirstBudgetIssue: { signal: PreflightSignal & { code: "over_budget" }; measured: string | null } | null = null;
  if (
    !testnet
    && !stageFailed
    && typeof input.budgetUsdc === "number"
    && Number.isFinite(input.budgetUsdc)
    && input.budgetUsdc > 0
    && input.otherAcceptFirst
  ) {
    const other = input.otherAcceptFirst;
    const rawAsset = typeof other.asset === "string" ? other.asset.trim().toLowerCase() : "";
    const asset = /^0x[0-9a-f]{40}$/.test(rawAsset) ? rawAsset : null;
    const chainId = parseEip155ChainId(other.network);
    const baseMeta: Record<string, string | number | null> = {
      budgetUsdc: input.budgetUsdc,
      network: other.network ?? null,
      payTo: other.payTo ?? null,
      amountAtomic: other.amountAtomic ?? null,
      asset,
      offerSource: "first_accept",
    };
    if (chainId === ARC_MAINNET_CHAIN_ID) {
      otherFirstBudgetIssue = null;
    } else if (chainId === null || !asset || !isUsdcAsset(chainId, asset)) {
      otherFirstBudgetIssue = {
        measured: null,
        signal: {
          code: "over_budget",
          detail: `The first accept a default eip155 client signs (${other.network ?? "unknown network"}) does not use a known USDC asset for its chain, so its cost cannot be verified against caller budget ${input.budgetUsdc.toFixed(6)} USDC.`,
          meta: { ...baseMeta, reason: "unknown_asset" },
        },
      };
    } else if (!other.amountAtomic || !/^\d+$/.test(other.amountAtomic)) {
      otherFirstBudgetIssue = {
        measured: null,
        signal: {
          code: "over_budget",
          detail: `The first accept a default eip155 client signs (${other.network}) states no plain decimal USDC amount, so its cost cannot be verified against caller budget ${input.budgetUsdc.toFixed(6)} USDC.`,
          meta: { ...baseMeta, reason: "amount_unreadable" },
        },
      };
    } else if (exceedsUsdcBudgetAtomic(other.amountAtomic, input.budgetUsdc)) {
      const atomic = BigInt(other.amountAtomic);
      const otherUsdc = atomic <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(atomic) / 1_000_000 : null;
      otherFirstBudgetIssue = {
        measured: otherUsdc !== null ? otherUsdc.toFixed(6) : other.amountAtomic,
        signal: {
          code: "over_budget",
          detail: otherUsdc !== null
            ? `The first accept a default eip155 client signs (${other.network}) quotes ${otherUsdc.toFixed(6)} USDC, which exceeds caller budget ${input.budgetUsdc.toFixed(6)} USDC.`
            : `The first accept a default eip155 client signs (${other.network}) quotes ${other.amountAtomic} atomic USDC, which exceeds caller budget ${input.budgetUsdc.toFixed(6)} USDC.`,
          meta: { ...baseMeta, ...(otherUsdc !== null ? { priceUsdc: otherUsdc } : {}) },
        },
      };
    }
  }

  if (stageFailed) {
    sheet.skip("over_budget", "precondition_failed");
  } else if (!priceUnknown && input.priceUsdc! > input.budgetUsdc) {
    sheet.trip({
      code: "over_budget",
      detail: `Quoted price ${input.priceUsdc!.toFixed(6)} USDC exceeds caller budget ${input.budgetUsdc.toFixed(6)} USDC.`,
      meta: { priceUsdc: input.priceUsdc, budgetUsdc: input.budgetUsdc },
    }, { measured: input.priceUsdc!.toFixed(6), reference: budgetReference });
  } else if (otherFirstBudgetIssue) {
    sheet.trip(otherFirstBudgetIssue.signal, {
      measured: otherFirstBudgetIssue.measured,
      reference: budgetReference,
    });
  } else if (priceUnknown) {
    sheet.skip("over_budget", "price_unknown", { reference: budgetReference });
  } else {
    sheet.clear("over_budget", { measured: input.priceUsdc!.toFixed(6), reference: budgetReference });
  }

  /* Payee comparisons. A missing or unreadable reference is reported as such,
     never as agreement. */
  const absentNotes = new Set<"no_catalog_reference" | "no_saved_check">();
  const unavailable: string[] = [];
  const comparePayee = (
    code: "payto_differs_from_catalog" | "payto_differs_from_last_check",
    ref: PreflightRefState,
    absentReason: "no_catalog_reference" | "no_saved_check",
    label: string,
    tripDetail: (live: string, previous: string) => string,
  ) => {
    if (testnet) {
      sheet.skip(code, "not_applicable");
      return;
    }
    if (stageFailed || arcMissing || !livePayTo) {
      sheet.skip(code, "precondition_failed");
      return;
    }
    if (ref.status === "error") {
      sheet.skip(code, "reference_unavailable", { measured: livePayTo });
      unavailable.push(label);
      return;
    }
    const refPayTo = ref.status === "found" ? validNonZeroAddress(ref.payTo) : null;
    if (!refPayTo) {
      sheet.skip(code, absentReason, { measured: livePayTo });
      absentNotes.add(absentReason);
      return;
    }
    const reference = { source: ref.source, value: refPayTo, observedAt: ref.observedAt ?? null };
    if (refPayTo === livePayTo) {
      sheet.clear(code, { measured: livePayTo, reference });
      return;
    }
    sheet.trip({
      code,
      detail: tripDetail(livePayTo, refPayTo),
      meta: code === "payto_differs_from_catalog"
        ? { catalogPayTo: refPayTo, livePayTo }
        : { previousPayTo: refPayTo, livePayTo, source: ref.source },
    }, { measured: livePayTo, reference });
  };

  comparePayee("payto_differs_from_catalog", references.catalog, "no_catalog_reference", "catalogue",
    (live, previous) => `Live payee ${live} differs from catalogued payee ${previous}.`);
  comparePayee("payto_differs_from_last_check", references.lastCheck, "no_saved_check", "saved-check",
    (live, previous) => references.lastCheck.source === "arc_offer_checks"
      ? `Live payee ${live} differs from last saved check payee ${previous}.`
      : `Live payee ${live} differs from prior observed payee ${previous}.`);

  if (probe.failedChecks.includes("declares_input_schema")) {
    notes.push({ code: "missing_input_schema", detail: "Challenge and catalog do not declare an input schema." });
  }
  if (probe.failedChecks.includes("declares_output_schema")) {
    notes.push({ code: "missing_output_schema", detail: "Challenge and catalog do not declare an output schema." });
  }
  if (probe.failedChecks.includes("provider_documented")) {
    notes.push({ code: "provider_undocumented", detail: "No provider documentation URL is declared." });
  }

  const positive = (value: number | null | undefined) =>
    value !== null && value !== undefined && Number.isFinite(value) && value > 0 ? value : null;
  const previousPrice = positive(references.lastCheck.status === "found" ? references.lastCheck.priceUsdc : null)
    ?? positive(input.lastCheckPriceUsdc)
    ?? positive(input.lastObservationPriceUsdc);
  if (!priceUnknown && previousPrice !== null && Math.abs(input.priceUsdc! - previousPrice) > 1e-9) {
    notes.push({
      code: "price_changed",
      detail: `Price changed from ${previousPrice.toFixed(6)} USDC to ${input.priceUsdc!.toFixed(6)} USDC since the last saved check.`,
      meta: { previousPriceUsdc: previousPrice, currentPriceUsdc: input.priceUsdc },
    });
  }

  if (input.reasons.includes("NO_REPUTATION_DATA") || !input.statisticalEvidenceAvailable) {
    notes.push({
      code: "no_reputation_data",
      detail: "No historical Veyra reputation data is available for this counterparty.",
    });
  }
  if (absentNotes.has("no_catalog_reference")) {
    notes.push({
      code: "no_catalog_reference",
      detail: "This endpoint has no catalogue listing with a payee, so the live payee was not compared with one.",
    });
  }
  if (absentNotes.has("no_saved_check")) {
    notes.push({
      code: "no_saved_check",
      detail: "No saved Veyra check of this endpoint has a live payee to compare with.",
    });
  }
  if (unavailable.length > 0) {
    notes.push({
      code: "reference_unavailable",
      detail: `${BRAND.name} could not read its ${unavailable.join(" or ")} reference for this endpoint, so that payee comparison was not made.`,
    });
  }
  if (!stageFailed && priceUnknown) {
    notes.push({
      code: "price_not_quoted",
      detail: "The endpoint quoted no price for the empty probe request, so the budget was not compared. The price of a real request is in the challenge that request receives.",
    });
  }
  if (!testnet && !stageFailed && input.otherAcceptFirst) {
    const other = input.otherAcceptFirst;
    const named = [
      other.network ? `the ${other.network} accept` : "an accept",
      other.payTo ? ` to ${other.payTo}` : "",
      other.amountAtomic ? ` for ${other.amountAtomic} atomic units` : "",
    ].join("");
    notes.push({
      code: "offer_not_first",
      detail: `In the challenge an x402 client reads, a client registered for every eip155 network signs ${named} first, not the evaluated offer. Pay only preflight.offer: use an x402 v2 client restricted to ${ARC_MAINNET_NETWORK}, or veyra-trust-guard, which releases only that accept.`,
      meta: { network: other.network, payTo: other.payTo, amountAtomic: other.amountAtomic },
    });
  }

  const { checks, blocking } = sheet.ordered();
  return finish({
    checks,
    blocking,
    notes,
    offer: input.offer ?? null,
    evaluatedAt: input.evaluatedAt ?? new Date().toISOString(),
  });
}

/**
 * A verdict preflight reshaped for a refusal body: the payee comparisons that
 * were never made read "not measured" rather than a missing reference, notes
 * are dropped, and no offer is named, because none is payable.
 */
export function asRefusalPreflight(preflight: VerdictPreflight): VerdictPreflight {
  const checks = preflight.checks.map((check): PreflightCheck =>
    check.status === "not_reported" && check.code.startsWith("payto_")
      ? { code: check.code, status: "not_reported", reason: "precondition_failed" }
      : check);
  return finish({
    checks,
    blocking: preflight.blocking,
    notes: [],
    offer: null,
    evaluatedAt: preflight.evaluatedAt,
  });
}

export type RefusalStage = "unreachable" | "no_402" | "unparseable" | "no_arc_offer";

const REFUSAL_STAGES: ReadonlyArray<{ stage: RefusalStage; code: PreflightBlockingCode }> = [
  { stage: "unreachable", code: "endpoint_unreachable" },
  { stage: "no_402", code: "no_402_response" },
  { stage: "unparseable", code: "challenge_unparseable" },
  { stage: "no_arc_offer", code: "arc_mainnet_usdc_missing" },
];

/**
 * The preflight a refusal carries. The stage that failed trips, the stages
 * before it are clear, and everything after it is reported as not measured.
 */
export function buildRefusalPreflight(input: {
  stage: RefusalStage;
  evaluatedAt: string;
  detail?: string;
  /** The last HTTP status the endpoint answered with, when it answered. */
  httpStatus?: number | null;
  /** Networks the challenge did offer, for an arc_mainnet_usdc_missing refusal. */
  networks?: ReadonlyArray<string>;
  /**
   * Arc mainnet accepts the 402 did hold, none of them a USDC "exact" offer
   * with a readable payee and a plain decimal amount, for an
   * arc_mainnet_usdc_missing refusal: the detail names them.
   */
  unscoredArcOffers?: ReadonlyArray<ArcOfferInput>;
}): VerdictPreflight {
  const sheet = new CheckSheet();
  const failedAt = REFUSAL_STAGES.findIndex((entry) => entry.stage === input.stage);
  REFUSAL_STAGES.forEach(({ code }, index) => {
    if (index < failedAt) {
      if (code === "no_402_response") sheet.clear(code, { measured: 402 });
      else if (code === "endpoint_unreachable" && input.httpStatus) sheet.clear(code, { measured: `HTTP ${input.httpStatus}` });
      else sheet.clear(code);
      return;
    }
    if (index > failedAt) return;
    const detail = input.detail ?? DETAIL[code as keyof typeof DETAIL];
    if (code === "arc_mainnet_usdc_missing") {
      /* Seller-supplied text: only CAIP-2 shaped ids, and only a few of them. */
      const offered = [...new Set((input.networks ?? []).map((network) => String(network).toLowerCase())
        .filter((network) => /^[a-z0-9-]{3,8}:[a-z0-9-]{1,32}$/.test(network)))].slice(0, 12);
      const unscored = distinctArcOffers(input.unscoredArcOffers ?? []);
      sheet.trip({
        code,
        detail: unscored.length > 0 && input.detail === undefined
          ? `${detail} The live 402 does hold ${unscored.length === 1 ? "an Arc mainnet accept" : `${unscored.length} Arc mainnet accepts`}, but not one USDC "exact" offer with a readable payee and a plain decimal amount: ${describeArcOffers(unscored)}.`
          : detail,
        meta: {
          network: null,
          ...(offered.length > 0 ? { offeredNetworks: offered.join(",") } : {}),
          ...(unscored.length > 0 ? { arcAccepts: unscored.length } : {}),
        },
      }, { reference: { source: "arc_mainnet", value: ARC_MAINNET_USDC_ADDRESS } });
    } else if (code === "no_402_response") {
      sheet.trip({ code, detail }, { measured: input.httpStatus ?? null });
    } else {
      sheet.trip({ code, detail });
    }
  });
  const { checks, blocking } = sheet.ordered();
  return finish({ checks, blocking, notes: [], offer: null, evaluatedAt: input.evaluatedAt });
}
