/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Every sentence the readout prints, in one place, so the copy rules can be
 * tested over it: PASS means "no concrete reason not to pay was found", never
 * an endorsement; Veyra never pays and never holds funds; a measurement that
 * did not run says so.
 *
 * Pure functions over a ReadoutView. No React. Outside this folder it imports
 * only modules without imports of their own (the brand and the API's
 * published preflight schema), plus types, so the node tests load it directly
 * and a client component can use it.
 *
 * The condition, reason, note and reference-source tables are checked against
 * the API's types at compile time (`satisfies`): a code the API adds without
 * words here fails the typecheck instead of printing a raw code.
 */

import { BRAND } from "../../lib/brand.ts";
import type {
  PreflightBlockingCode,
  PreflightCheckStatus,
  PreflightNotReportedReason,
  PreflightNoteCode,
  PreflightReferenceSource,
} from "../../lib/x402/trust-api/preflight.ts";
import { PREFLIGHT_MEANING_SENTENCE } from "../../lib/x402/trust-api/preflight-schema.ts";
import { formatUsdc6 } from "./format.ts";
import {
  CONTRACT_BLOCKING_CODES,
  LEGACY_BLOCKING_CODES,
  LEGACY_NOT_REPORTED,
  findCheck,
  payeeStatus,
  rowStatus,
  type ConditionStatus,
  type NoAnswerView,
  type ReadoutView,
} from "./verdict-view.ts";

export const HEADLINE = {
  pass: "No concrete reason not to pay.",
  block: "Do not pay.",
} as const;

export const NO_ANSWER_HEADLINE = "No answer.";

export const STAMP_WORD = { pass: "PASS", block: "BLOCK" } as const;

/** The fixed box under every readout. */
export const PASS_DOES_NOT_MEAN = [
  "It is not an endorsement of the seller.",
  "Delivery after payment is not tested.",
  `${BRAND.name} never pays and never holds funds. You sign every payment in your own x402 client.`,
] as const;

/** What preflight.result "pass" means: the API's own sentence, the one every
 *  answer carries as preflight.meaning. Shown on /developers. */
export const PREFLIGHT_MEANING = PREFLIGHT_MEANING_SENTENCE;

/**
 * What a check sends, without a count: a verdict makes several unpaid
 * requests with no payment header (usually one to read the 402 and one scored
 * probe, and Auto-detect tries the other method when the first finds no Arc
 * offer), so the copy never says "one".
 */
export const MEASURING_LINE = "Measuring… unpaid requests, no payment header";

export const NEXT_IF_YOU_PAY_TITLE = "If you decide to pay";
export const NEXT_IF_YOU_PAY_BODY = "Use your own x402 client under your own rules. Veyra never pays and never holds funds.";
export const NEXT_IF_YOU_PAY =
  "If you decide to pay: use your own x402 client under your own rules. Veyra never pays and never holds funds.";

/** One plain sentence per block condition, said as what was checked. */
export const CONDITION_SENTENCE: Record<string, string> = {
  endpoint_unreachable: "The endpoint must answer the unpaid probe.",
  no_402_response: "The endpoint must answer with HTTP 402 Payment Required.",
  challenge_unparseable: "The 402 challenge must be a readable x402 offer.",
  critical_failure: "The probe must not hit a critical protocol failure.",
  arc_mainnet_usdc_missing: "The offer must include USDC on Arc Mainnet (eip155:5042), in a challenge an x402 client reads as x402 v2.",
  multiple_arc_offers:
    `The challenge (PAYMENT-REQUIRED header and body together) must carry exactly one Arc Mainnet offer that ${BRAND.name} can read, so there is one payee and one price.`,
  over_budget: "The quoted price must be within your budget.",
  payto_differs_from_catalog: "The live payee must match the payee in the catalogue listing.",
  payto_differs_from_last_check: "The live payee must match the payee from Veyra's last saved check.",
} satisfies Record<PreflightBlockingCode, string>;

/** What a tripped condition means for the caller. */
export const TRIPPED_SENTENCE: Record<string, string> = {
  endpoint_unreachable: "The endpoint did not answer the unpaid probe.",
  no_402_response: "The endpoint did not answer with HTTP 402 Payment Required.",
  challenge_unparseable: "The 402 challenge could not be read as an x402 offer.",
  critical_failure: "The probe hit a critical protocol failure.",
  arc_mainnet_usdc_missing: "There is no usable USDC offer on Arc Mainnet, or the challenge is not x402 v2, so no client signs it as checked.",
  multiple_arc_offers:
    `The challenge carries more than one Arc Mainnet offer, or one that ${BRAND.name} cannot read, so the payee or the price is ambiguous.`,
  over_budget: "The quoted price is above your budget.",
  payto_differs_from_catalog: "The live payee is not the payee in the catalogue listing.",
  payto_differs_from_last_check: "The live payee is not the payee Veyra saw at its last saved check.",
} satisfies Record<PreflightBlockingCode, string>;

/** Why a condition was not measured: the short label a readout cell shows. */
export const REASON_LABEL: Record<string, string> = {
  no_catalog_reference: "no catalogue payee to compare with",
  no_saved_check: "no saved check to compare with",
  reference_unavailable: "reference lookup failed",
  // No order: a refusal can trip a later condition and leave an earlier one unmeasured.
  precondition_failed: "the check stopped at another condition",
  price_unknown: "price quoted per request",
  not_applicable: "not applicable",
  [LEGACY_NOT_REPORTED]: "not reported by the API",
} satisfies Record<PreflightNotReportedReason | typeof LEGACY_NOT_REPORTED, string>;

/** Why a condition was not measured, in full: the field reference on
 *  /developers, in the terms lib/x402/trust-api/preflight.ts documents. */
export const REASON_DETAIL: Record<string, string> = {
  no_catalog_reference: "The endpoint has no catalogue listing with a payee, so the live payee was not compared with one.",
  no_saved_check: `No saved ${BRAND.name} check of the endpoint (arc_offer_checks) has a live payee to compare with.`,
  reference_unavailable: "The catalogue or saved-check lookup failed or timed out, so that payee comparison was not made.",
  precondition_failed: "Another condition tripped, so this one was not measured.",
  price_unknown: "The empty probe was quoted 0: the endpoint prices each request, so the budget was not compared.",
  not_applicable: "The condition does not apply to this answer's scope (a testnet clearance, not Arc Mainnet).",
} satisfies Record<PreflightNotReportedReason, string>;

/** What each note code says. Notes never block on their own. */
export const NOTE_DETAIL: Record<string, string> = {
  missing_input_schema: "Neither the challenge nor the catalogue declares an input schema.",
  missing_output_schema: "Neither the challenge nor the catalogue declares an output schema.",
  provider_undocumented: "No provider documentation URL is declared.",
  price_changed: "The price differs from the last saved check (meta: previousPriceUsdc, currentPriceUsdc).",
  no_reputation_data: `${BRAND.name} has no history of this counterparty yet.`,
  no_catalog_reference: "No catalogue listing with a payee, so that payee comparison was not made.",
  no_saved_check: "No saved check with a live payee, so that payee comparison was not made.",
  reference_unavailable: "A payee reference could not be read, so that comparison was not made.",
  price_not_quoted: "The empty probe was quoted no price, so the budget was not compared.",
  offer_not_first:
    "A client that accepts every EVM network signs another accept in this 402 first (meta: network, payTo, amountAtomic). Pay only preflight.offer, from an x402 v2 client restricted to eip155:5042 or through veyra-trust-guard. When that first accept exceeds your budget or is not a known USDC for its chain, over_budget blocks.",
} satisfies Record<PreflightNoteCode, string>;

export const STATUS_LABEL: Record<ConditionStatus, string> = {
  clear: "clear",
  tripped: "tripped",
  not_reported: "not reported",
};

export const LEGEND = {
  clear: "evaluated, did not trip.",
  tripped: "stops the payment.",
  not_reported: "not measured on this check; the cell says why. It is not a pass of that condition.",
} as const;

/** The statuses in the API's terms, for the field reference on /developers. */
export const STATUS_DETAIL: Record<string, string> = {
  clear: "Evaluated, and it did not trip.",
  tripped: "Evaluated, and it stops the payment. The code is also in blocking[].",
  not_reported: "Not measured on this check; reason says why. It is not a pass of that condition.",
} satisfies Record<PreflightCheckStatus, string>;

const REFERENCE_SOURCE: Record<string, string> = {
  arc_offer_index: "catalogue listing",
  arc_offer_checks: "last saved check",
  // No longer produced; older answers can still carry it.
  x402_endpoint_observations: "earlier observation",
  caller_budget: "your budget",
  arc_mainnet: "Arc Mainnet USDC",
} satisfies Record<PreflightReferenceSource, string>;

/** What each reference source is, for the field reference on /developers. */
export const SOURCE_DETAIL: Record<string, string> = {
  arc_offer_index: "The catalogue: the payee the listing names in the 7-day Arc index.",
  arc_offer_checks: "The saved scheduled checks: the live payee the last one saw.",
  x402_endpoint_observations: "No longer produced; it stays listed so older answers still read.",
  caller_budget: "Your budgetUsdc, compared with the quoted price.",
  arc_mainnet: "USDC on Arc Mainnet (eip155:5042), the asset an offer must use.",
} satisfies Record<PreflightReferenceSource, string>;

export function referenceSourceLabel(source: string): string {
  return REFERENCE_SOURCE[source] ?? source.replaceAll("_", " ");
}

export function reasonLabel(reason: string | null): string {
  if (!reason) return "not reported";
  return REASON_LABEL[reason] ?? reason.replaceAll("_", " ");
}

export function headline(view: ReadoutView): string {
  return HEADLINE[view.result];
}

export type TargetLine = {
  /** The URL the readout is about: the one requested, else the identity. */
  url: string | null;
  /** The identity the answer is filed under, when it differs from the URL requested. */
  filedUnder: string | null;
};

/**
 * The readout's target. The API requests the URL as given (probedUrl) and
 * files the answer under the URL normalized (resource: no trailing slash,
 * sorted query); "/quote/" and "/quote" can be different endpoints, so the
 * readout names the one that was requested and says where it is filed.
 */
export function targetLine(view: Pick<ReadoutView, "probedUrl" | "resource">): TargetLine {
  const url = view.probedUrl ?? view.resource;
  const filedUnder = view.probedUrl && view.resource && view.probedUrl !== view.resource ? view.resource : null;
  return { url, filedUnder };
}

export const PROBED_AS_GIVEN = "probed as given; filed under";

export function trippedCodes(view: ReadoutView): string[] {
  return view.checks.filter((check) => check.status === "tripped").map((check) => check.code);
}

/** "0 / N block conditions tripped". N always comes from the check list. */
export function tallyLine(view: ReadoutView): string {
  return `${view.summary.tripped} / ${view.summary.total} block conditions tripped`;
}

/**
 * The stored home examples were captured before the API listed its checks.
 * Said outside any fold, so a phone reader sees it too: such an answer reports
 * only its result and what tripped, under the older condition list.
 */
export const LEGACY_EXAMPLE_NOTE =
  `Captured before the API listed its checks: this older answer reports only its result and the codes that tripped, from the ${LEGACY_BLOCKING_CODES.length} conditions it had then. A live check lists all ${CONTRACT_BLOCKING_CODES.length} conditions, each as clear, tripped or not reported.`;

/** The caption over a full condition list, worded by where the list comes from. */
export function blockCodeCaption(view: Pick<ReadoutView, "checksSource" | "summary">): string {
  const { tripped, clear, notReported, total } = view.summary;
  if (view.checksSource === "legacy") {
    return `This older answer names what tripped: ${tripped} of the ${total} conditions it had then. It does not report the other ${notReported}, which is not a pass of them.`;
  }
  return `All ${total} block conditions on this check: ${tripped} tripped, ${clear} clear, ${notReported} not reported.`;
}

/** "Evaluated x / N · y not reported". */
export function evaluatedLine(view: ReadoutView): string {
  const evaluated = view.summary.clear + view.summary.tripped;
  return `Evaluated ${evaluated} / ${view.summary.total} · ${view.summary.notReported} not reported`;
}

/** The plain sentences under the headline. */
export function verdictSentences(view: ReadoutView): string[] {
  if (view.result === "block") {
    const sentences = trippedCodes(view).map((code) => TRIPPED_SENTENCE[code] ?? `Block condition ${code} tripped.`);
    if (view.refusal) {
      sentences.push(`${BRAND.name} answered HTTP ${view.httpStatus} with ${view.refusal.code}; conditions marked not reported were not measured.`);
    }
    if (sentences.length === 0) sentences.push("The API returned BLOCK.");
    sentences.push("Your agent should stop before signing.");
    return sentences;
  }

  const sentences: string[] = [];
  const price = view.priceQuoted
    ? "the price is within your budget"
    : "the price is quoted per request, so the budget is enforced when you pay";
  sentences.push(`The endpoint answered with an Arc USDC challenge and ${price}.`);
  sentences.push(payeeSentence(view));
  return sentences;
}

const PAYEE_CODES = ["payto_differs_from_catalog", "payto_differs_from_last_check"] as const;

/** What the response says about the payee comparisons, worded by source: an
 *  older response without checks says nothing either way, so neither "a
 *  comparison ran" nor "none ran" may be claimed for it. */
export function payeeSentence(view: ReadoutView): string {
  const payee = payeeStatus(view);
  const checks = PAYEE_CODES.map((code) => findCheck(view, code));
  if (payee === "same") {
    const compared = checks
      .filter((check) => check?.status === "clear" && check.reference)
      .map((check) => referenceSourceLabel(check!.reference!.source));
    return `The payee matches the ${compared.join(" and the ")}.`;
  }
  if (payee === "differs") {
    return "The live payee differs from a reference payee.";
  }
  if (view.checksSource === "legacy") {
    return "This response does not report payee comparisons.";
  }
  const reasons = [...new Set(checks
    .filter((check) => check?.status === "not_reported")
    .map((check) => reasonLabel(check!.reason)))];
  return reasons.length > 0
    ? `No payee comparison was made on this check (${reasons.join("; ")}).`
    : "No payee comparison was reported on this check.";
}

export type MeasurementTone = "ok" | "tripped" | "not_reported" | "info";

export type MeasurementRow = {
  key: "reachability" | "challenge" | "network" | "price" | "payee" | "method";
  field: string;
  measured: string;
  measuredSub: string | null;
  compared: string;
  comparedSub: string | null;
  tone: MeasurementTone;
  result: string;
  /** The notes fold, linked from the challenge row. */
  linksNotes?: boolean;
};

const RESULT_TEXT: Record<MeasurementTone, string> = {
  ok: "✓ ok",
  tripped: "✕ tripped",
  not_reported: "○ not reported",
  info: "— info",
};

const DASH = "—";

/** The notes about what a challenge declares (schemas and documentation). */
const METADATA_NOTE_CODES = new Set(["missing_input_schema", "missing_output_schema", "provider_undocumented"]);

/**
 * The six labelled rows: field · measured live · compared with · result.
 * `requestedMethod` is what the form asked with ("" for Auto), when known.
 */
export function measurementRows(
  view: ReadoutView,
  budgetUsdc: number | null,
  requestedMethod: "" | "GET" | "POST" | null = null,
): MeasurementRow[] {
  const probe = view.probe;
  const offer = view.offer;
  const reachTone: MeasurementTone = rowStatus(view, ["endpoint_unreachable", "no_402_response"]);
  const reachCheck = findCheck(view, "endpoint_unreachable");
  const statusCheck = findCheck(view, "no_402_response");
  const challengeTone: MeasurementTone = rowStatus(view, ["challenge_unparseable", "critical_failure"]);
  const challengeCheck = findCheck(view, "challenge_unparseable");
  const networkTone: MeasurementTone = rowStatus(view, ["arc_mainnet_usdc_missing", "multiple_arc_offers"]);
  const offersCheck = findCheck(view, "multiple_arc_offers");
  const priceTone: MeasurementTone = rowStatus(view, ["over_budget"]);
  const budget = view.budgetUsdc ?? budgetUsdc;

  const reachability: MeasurementRow = {
    key: "reachability",
    field: "Reachability",
    measured: probe?.httpStatus != null
      ? `HTTP ${probe.httpStatus}`
      : typeof statusCheck?.measured === "number"
        ? `HTTP ${statusCheck.measured}`
        : reachCheck?.measured != null ? String(reachCheck.measured) : DASH,
    measuredSub: probe?.latencyMs != null ? `${probe.latencyMs} ms round trip` : null,
    compared: "Must answer the probe with HTTP 402",
    comparedSub: null,
    tone: reachTone,
    result: RESULT_TEXT[reachTone],
  };

  /* Only the notes about what the challenge declares; payee and price notes
     are counted on the Notes fold, not under the challenge. */
  const gaps = view.notes.filter((note) => METADATA_NOTE_CODES.has(note.code)).length;
  const challenge: MeasurementRow = {
    key: "challenge",
    field: "402 challenge",
    measured: probe?.challengeParseable === true
      ? "parseable x402"
      : probe?.challengeParseable === false
        ? "not parseable"
        : challengeCheck?.measured != null ? String(challengeCheck.measured) : DASH,
    measuredSub: [
      probe?.integrityScore != null ? `integrity ${probe.integrityScore}/100` : null,
      gaps > 0 ? `${gaps} metadata ${gaps === 1 ? "gap" : "gaps"}, see notes` : null,
    ].filter(Boolean).join(" · ") || null,
    compared: "Must be a valid x402 offer",
    comparedSub: null,
    tone: challengeTone,
    result: RESULT_TEXT[challengeTone],
    linksNotes: gaps > 0,
  };

  const network = offer?.network ?? view.network;
  const offers = typeof offersCheck?.measured === "number" ? offersCheck.measured : null;
  const networkRow: MeasurementRow = {
    key: "network",
    field: "Network",
    measured: network ?? DASH,
    measuredSub: [
      network === "eip155:5042" ? "Arc Mainnet · USDC" : null,
      // multiple_arc_offers counts every Arc Mainnet offer in the 402, any asset or scheme.
      offers !== null ? `${offers} Arc Mainnet ${offers === 1 ? "offer" : "offers"}` : null,
    ].filter(Boolean).join(" · ") || null,
    compared: offersCheck ? "One Arc Mainnet offer" : "Arc Mainnet USDC option required",
    comparedSub: null,
    tone: networkTone,
    result: RESULT_TEXT[networkTone],
  };

  const price = offer?.priceUsdc ?? view.priceUsdc;
  const priceRow: MeasurementRow = {
    key: "price",
    field: "Price",
    measured: !view.priceQuoted ? "quoted per request" : price !== null ? `${formatUsdc6(price)} USDC` : DASH,
    measuredSub: !view.priceQuoted ? "0 on the empty probe" : null,
    compared: budget !== null ? `Your budget ${formatUsdc6(budget)} USDC` : "Your budget (not reported)",
    comparedSub: null,
    tone: priceTone,
    result: priceTone === "ok" ? "✓ within" : priceTone === "tripped" ? "✕ over budget" : RESULT_TEXT[priceTone],
  };

  const payee = payeeStatus(view);
  const references = ["payto_differs_from_catalog", "payto_differs_from_last_check"].map((code) => {
    const check = findCheck(view, code);
    const name = code === "payto_differs_from_catalog" ? "Catalogue payee" : "Last saved check";
    if (!check) return `${name}: not reported`;
    if (check.status === "not_reported") return `${name}: ${reasonLabel(check.reason)}`;
    if (check.status === "clear") return `${name}: ${check.reference ? "same" : "no difference reported"}`;
    // A difference names the reference payee, so the reader sees both addresses.
    const value = check.reference ? String(check.reference.value) : null;
    return `${name}: differs${value ? ` (${value})` : ""}`;
  });
  const payeeTone: MeasurementTone = payee === "differs" ? "tripped" : payee === "same" ? "ok" : "not_reported";
  const payeeRow: MeasurementRow = {
    key: "payee",
    field: "Payee",
    measured: offer?.payTo ?? view.payTo ?? DASH,
    measuredSub: null,
    compared: "Catalogue payee and last saved check",
    comparedSub: references.join(" · "),
    tone: payeeTone,
    result: payee === "differs" ? "✕ differs" : payee === "same" ? "✓ same" : "○ none reported",
  };

  /* A refusal names one method, but on Auto the other one may have been
     tried as well, before or after it. */
  const method: MeasurementRow = {
    key: "method",
    field: "Method",
    measured: view.method ?? DASH,
    measuredSub: null,
    compared: view.kind === "refusal" ? "Method named in the refusal" : "Method used for the probe",
    comparedSub: view.kind === "refusal" && requestedMethod === "" ? AUTO_REFUSAL_METHOD_NOTE : null,
    tone: "info",
    result: RESULT_TEXT.info,
  };

  return [reachability, challenge, networkRow, priceRow, payeeRow, method];
}

/** The API counts the latest stored observations up to this many, plus the
 *  live probe (ENDPOINT_HISTORY_LIMIT in lib/x402/trust-api/observations.ts). */
export const OBSERVATIONS_COUNT_LIMIT = 200;

/** The evidence count as of the readout's issue time. A count above the limit
 *  means the stored history was cut at it, so it reads "200+". */
export function observationsLine(count: number | null, issued: string | null): string {
  const asOf = issued ? ` · as of ${issued}` : "";
  if (count === null) return `observations not reported${asOf}`;
  if (count > OBSERVATIONS_COUNT_LIMIT) return `${OBSERVATIONS_COUNT_LIMIT}+ observations on record${asOf}`;
  return `${count} ${count === 1 ? "observation" : "observations"} on record${asOf}`;
}

/** "missing_input_schema" → "input schema missing" style labels for evidence dimensions. */
export function humanise(value: string): string {
  return value.replaceAll("_", " ").replaceAll("-", " ");
}

export type NextStep = { label: string; title: string; body: string };

export function nextSteps(view: ReadoutView, expiry: string | null, expired: boolean): NextStep[] {
  const first: NextStep = view.result === "pass"
    ? { label: "Next · 1", title: NEXT_IF_YOU_PAY_TITLE, body: NEXT_IF_YOU_PAY_BODY }
    : {
      label: "Next · 1",
      title: "Do not sign this payment",
      body: "Stop before signing. Check again after the seller fixes the tripped condition, or pick another endpoint from the index. Veyra never pays and never holds funds.",
    };
  const upgradePrice = view.upgrade?.priceUsdc;
  const second: NextStep = {
    label: "Next · 2",
    title: "Need more than one check?",
    body: upgradePrice != null
      ? `Endpoint history, ${upgradePrice} USDC on Arc: latency, uptime, price and payee changes over time.`
      : "Paid endpoint history on Arc: latency, uptime, price and payee changes over time.",
  };
  const third: NextStep = {
    label: "Next · 3",
    title: "Check again close to payment",
    body: expiry
      ? `A readout is valid for minutes, not hours; this one ${expired ? "expired" : "expires"} at ${expiry}.`
      : "A readout is valid for minutes, not hours. Run the check again right before you pay.",
  };
  return [first, second, third];
}

/** Turn a verdict error code into words. Used for the form's own validation
 *  too, so the field error and a server refusal read the same. */
export function friendlyVerdictError(
  code: string | null | undefined,
  serverMessage: string | null | undefined,
  maxBudget: number,
  exampleUrl: string,
): string {
  switch (code) {
    case "resource_required":
    case "resource_not_a_url":
      return `Enter a valid absolute HTTPS URL (for example, ${exampleUrl}).`;
    case "resource_scheme_unsupported":
      return "Only public HTTPS URLs are supported. Plain HTTP, localhost, and private network addresses cannot be checked.";
    case "resource_credentials_unsupported":
      return "Remove the user name and password from the URL. Veyra does not send credentials to an endpoint.";
    case "method_unsupported":
      return "Only GET and POST can be checked.";
    case "arc_mainnet_not_offered":
      return "This endpoint answered with HTTP 402, but offered no usable Arc Mainnet USDC option.";
    case "no_payable_challenge":
      return "This endpoint answered without a readable HTTP 402 payment challenge.";
    case "endpoint_unreachable":
      return "The target endpoint did not answer or timed out during the probe.";
    case "arc_quote_unavailable":
      return "The live Arc Mainnet USDC offer could not be confirmed from this endpoint right now.";
    case "budget_invalid":
      return `Enter an optional budget greater than 0 and at most ${maxBudget} USDC.`;
    case "rate_limited":
      return serverMessage || "Too many free checks from this address. Wait a moment and try again.";
    default:
      return serverMessage || "The live check is unavailable right now. Try again shortly.";
  }
}

/** The method select's default option, short enough for a half-width cell on
 *  a phone; the hint under it says what Auto does. */
export const METHOD_AUTO_LABEL = "Auto";

/** Auto tries the catalogued method (or POST), and the other one only when
 *  that finds no Arc offer: not always both. */
export function methodHint(method: "" | "GET" | "POST"): string {
  return method === "" ? "GET/POST as needed" : `${method} only`;
}

export const AUTO_REFUSAL_METHOD_NOTE = "Auto may have tried both GET and POST";

/** Run pressed with an empty URL field: a prompt that offers the example. The
 *  example only fills the field; the visitor still presses Run. */
export const EMPTY_URL_PROMPT = "Enter an endpoint URL to check, or";
export const EMPTY_URL_USE_EXAMPLE = "fill in the example URL";

/** Advice for no_payable_challenge depends on what the form asked: on
 *  Auto-detect the API already tried both methods. */
export function noPayableChallengeAdvice(methodChosen: "" | "GET" | "POST"): string {
  return methodChosen === ""
    ? "Auto-detect tried both GET and POST."
    : `Only ${methodChosen} was tried. Try the other method, or Auto-detect to try both.`;
}

export type NoAnswerCopy = { headline: string; message: string; advice: string };

export function noAnswerCopy(view: NoAnswerView, maxBudget: number, exampleUrl: string): NoAnswerCopy {
  const message = friendlyVerdictError(view.code, view.message, maxBudget, exampleUrl);
  switch (view.advice) {
    case "fix_input":
      return { headline: NO_ANSWER_HEADLINE, message, advice: "Fix the input and run the check again." };
    case "retry_later":
      return { headline: NO_ANSWER_HEADLINE, message, advice: "Wait a moment and try again. That is not a pass." };
    case "unavailable":
      return {
        headline: NO_ANSWER_HEADLINE,
        message: view.code ? message : `${BRAND.name} did not return a readable answer.`,
        advice: `${BRAND.name} could not check this endpoint. That is not a pass.`,
      };
    default:
      return {
        headline: NO_ANSWER_HEADLINE,
        message: view.code ? message : `${BRAND.name} answered without a preflight result.`,
        advice: "Without a preflight result there is no answer. That is not a pass.",
      };
  }
}
