/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { isAddress, zeroAddress } from "viem";
import { BRAND } from "../../brand.ts";
import { ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../../wallet/arc.ts";

/** Every condition a preflight evaluates, in the fixed order `checks` uses. */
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
  | "price_not_quoted";

export type PreflightSignal = {
  code: PreflightBlockingCode | PreflightNoteCode;
  detail: string;
  meta?: Record<string, string | number | null>;
};

export type PreflightCheckStatus = "clear" | "tripped" | "not_reported";

export type PreflightNotReportedReason =
  /** The resource has no catalogue row with a listed payee. */
  | "no_catalog_reference"
  /** No saved check with a live payee, and no trusted prior observation. */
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
  /** Every Arc mainnet USDC accept seen in the live 402 reads. */
  arcOffers?: ReadonlyArray<{ payTo: string; amountAtomic: string }>;
  offer?: PreflightOffer | null;
  scope?: PreflightScope;
  evaluatedAt?: string;
  /** @deprecated Use references.catalog. */
  catalogPayTo?: string | null;
  /** @deprecated Use references.lastCheck. */
  lastCheckPayTo?: string | null;
  lastCheckPriceUsdc?: number | null;
  /** @deprecated Use references.lastCheck with a trusted observation. */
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

/** Distinct Arc offers by lowercased payee and amount. */
export function distinctArcOffers(
  offers: ReadonlyArray<{ payTo: string; amountAtomic: string }>,
): Array<{ payTo: string; amountAtomic: string }> {
  const seen = new Map<string, { payTo: string; amountAtomic: string }>();
  for (const offer of offers) {
    const payTo = String(offer.payTo ?? "").toLowerCase();
    const amountAtomic = normalizeAtomic(offer.amountAtomic);
    const key = `${payTo}|${amountAtomic}`;
    if (!seen.has(key)) seen.set(key, { payTo, amountAtomic });
  }
  return [...seen.values()];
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
    if (offers.length > 1) {
      const payees = [...new Set(offers.map((offer) => offer.payTo))];
      const listed = offers.map((offer) => `${offer.payTo} for ${offer.amountAtomic} atomic USDC`).join("; ");
      sheet.trip({
        code: "multiple_arc_offers",
        detail: `The live 402 offers ${offers.length} different Arc mainnet USDC payment options (${listed}). A client could sign any of them, so no single offer can be checked.`,
        meta: { offers: offers.length, payees: payees.join(",") },
      }, { measured: offers.length });
    } else {
      sheet.clear("multiple_arc_offers", { measured: offers.length });
    }
  }

  const budgetReference = { source: "caller_budget" as const, value: input.budgetUsdc.toFixed(6) };
  const priceUnknown = input.priceUnknown || input.priceUsdc === null;
  if (stageFailed) {
    sheet.skip("over_budget", "precondition_failed");
  } else if (priceUnknown) {
    sheet.skip("over_budget", "price_unknown", { reference: budgetReference });
  } else if (input.priceUsdc! > input.budgetUsdc) {
    sheet.trip({
      code: "over_budget",
      detail: `Quoted price ${input.priceUsdc!.toFixed(6)} USDC exceeds caller budget ${input.budgetUsdc.toFixed(6)} USDC.`,
      meta: { priceUsdc: input.priceUsdc, budgetUsdc: input.budgetUsdc },
    }, { measured: input.priceUsdc!.toFixed(6), reference: budgetReference });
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
      sheet.trip({
        code,
        detail,
        meta: { network: null, ...(offered.length > 0 ? { offeredNetworks: offered.join(",") } : {}) },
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
