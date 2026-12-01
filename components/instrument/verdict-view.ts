/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * readVerdictView: how the Instrument surface reads an answer from
 * POST /api/x402/v1/verdict (or the MCP veyra_check_endpoint result).
 *
 * The answer is preflight.result and nothing else. The response's policy
 * label, its grant flag, its exposure figure and its prose summary are never
 * read here: a label such as ALLOW_WITH_LIMITS sits next to a BLOCK on the
 * same response, and the prose talks about Veyra paying, which it never does.
 *
 * The body is read as `unknown`, field by field. Newer servers add
 * preflight.checks / summary / offer / meaning / evaluatedAt and put a
 * preflight object on refusals (422, 502); older servers and saved fixtures
 * do not. Every new field is optional here, and a missing one degrades to
 * "not reported" rather than to a claim that a comparison ran.
 *
 * Its only import is the API's published preflight schema, a module with no
 * imports of its own, so the node tests load this file directly and a client
 * component can use it without pulling in server code.
 */

import {
  PUBLISHED_NOT_REPORTED_REASONS,
  PUBLISHED_PREFLIGHT_CODES,
} from "../../lib/x402/trust-api/preflight-schema.ts";

/** The eight block conditions a server that predates preflight.checks reports
 *  through preflight.blocking. Frozen: it describes those older answers. */
export const LEGACY_BLOCKING_CODES = [
  "endpoint_unreachable",
  "no_402_response",
  "challenge_unparseable",
  "critical_failure",
  "arc_mainnet_usdc_missing",
  "over_budget",
  "payto_differs_from_catalog",
  "payto_differs_from_last_check",
] as const;

/** The conditions of the preflight.checks contract, in its fixed order: the
 *  API's own list (the trust API tests pin it to PREFLIGHT_BLOCKING_CODES). */
export const CONTRACT_BLOCKING_CODES = PUBLISHED_PREFLIGHT_CODES;

/** Why a condition was not measured, as the API names it. */
export const NOT_REPORTED_REASONS = PUBLISHED_NOT_REPORTED_REASONS;

/** The reason this reader uses when the API predates preflight.checks. */
export const LEGACY_NOT_REPORTED = "not_reported_by_api";

export type ConditionStatus = "clear" | "tripped" | "not_reported";

export type ConditionReference = {
  source: string;
  value: string | number;
  observedAt: string | null;
};

export type ConditionView = {
  code: string;
  status: ConditionStatus;
  /** Present only when status is not_reported: an API reason, or LEGACY_NOT_REPORTED. */
  reason: string | null;
  measured: string | number | null;
  reference: ConditionReference | null;
  detail: string | null;
};

export type SignalView = {
  code: string;
  detail: string;
  meta: Record<string, string | number | null> | null;
};

export type OfferView = {
  scheme: string | null;
  network: string | null;
  asset: string | null;
  payTo: string | null;
  amountAtomic: string | null;
  priceUsdc: number | null;
  maxTimeoutSeconds: number | null;
  /** "preflight": the exact accept the API evaluated. "verdict": rebuilt from payTo/network/priceUsdc. */
  source: "preflight" | "verdict";
};

export type ProbeView = {
  reachable: boolean | null;
  respondedWith402: boolean | null;
  challengeParseable: boolean | null;
  httpStatus: number | null;
  latencyMs: number | null;
  integrityScore: number | null;
};

export type EvidenceView = {
  /** Percent, 0 to 100. */
  coverage: number | null;
  observations: number | null;
  observed: string[];
  missing: string[];
};

export type ReadoutSummary = { total: number; tripped: number; clear: number; notReported: number };

export type ReadoutView = {
  kind: "verdict" | "refusal";
  httpStatus: number;
  result: "pass" | "block";
  checks: ConditionView[];
  /** "api": preflight.checks was present and copied. "legacy": derived from blocking[] and result. */
  checksSource: "api" | "legacy";
  summary: ReadoutSummary;
  blocking: SignalView[];
  notes: SignalView[];
  offer: OfferView | null;
  refusal: { code: string; message: string | null } | null;
  /** The identity the answer is filed under: the URL normalized (no trailing slash, sorted query). */
  resource: string | null;
  /** The URL that was requested, trailing slash and query as given. Null on older servers. */
  probedUrl: string | null;
  method: string | null;
  network: string | null;
  payTo: string | null;
  priceUsdc: number | null;
  /** False when the endpoint quotes per request (zero on the empty probe). */
  priceQuoted: boolean;
  /** The caller budget the API compared with, when the response says. */
  budgetUsdc: number | null;
  probe: ProbeView | null;
  evidence: EvidenceView | null;
  upgrade: { endpoint: string | null; priceUsdc: number | null } | null;
  meaning: string | null;
  evidenceHash: string | null;
  verdictVersion: string | null;
  policyVersion: string | null;
  signed: boolean | null;
  issuedAt: string | null;
  expiresAt: string | null;
  evaluatedAt: string | null;
};

export type NoAnswerAdvice = "fix_input" | "retry_later" | "unavailable" | "no_result";

export type NoAnswerView = {
  kind: "no_answer";
  httpStatus: number;
  code: string | null;
  message: string | null;
  advice: NoAnswerAdvice;
};

export type VerdictView = ReadoutView | NoAnswerView;

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const bool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);
const strList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

function readSignals(value: unknown): SignalView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRec(item)) return [];
    const code = str(item.code);
    if (!code) return [];
    let meta: SignalView["meta"] = null;
    if (isRec(item.meta)) {
      meta = {};
      for (const [key, entry] of Object.entries(item.meta)) {
        if (typeof entry === "string" || entry === null || num(entry) !== null) meta[key] = entry as string | number | null;
      }
    }
    return [{ code, detail: str(item.detail) ?? "", meta }];
  });
}

function readReference(value: unknown): ConditionReference | null {
  if (!isRec(value)) return null;
  const source = str(value.source);
  const raw = value.value;
  const refValue = typeof raw === "string" && raw.length > 0 ? raw : num(raw);
  if (!source || refValue === null) return null;
  return { source, value: refValue, observedAt: str(value.observedAt) };
}

function readMeasured(value: unknown): string | number | null {
  return typeof value === "string" ? (value.length > 0 ? value : null) : num(value);
}

/** preflight.checks, copied as the API sent them. Null when absent or empty. */
function readApiChecks(value: unknown): ConditionView[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const checks: ConditionView[] = [];
  for (const item of value) {
    if (!isRec(item)) continue;
    const code = str(item.code);
    if (!code) continue;
    const raw = str(item.status);
    const status: ConditionStatus = raw === "clear" || raw === "tripped" ? raw : "not_reported";
    checks.push({
      code,
      status,
      reason: status === "not_reported" ? (str(item.reason) ?? LEGACY_NOT_REPORTED) : null,
      measured: readMeasured(item.measured),
      reference: readReference(item.reference),
      detail: str(item.detail),
    });
  }
  return checks.length > 0 ? checks : null;
}

/** Without preflight.checks: the 8 legacy codes. A code is tripped when it is
 *  in blocking[]. The payee comparisons are never claimed, because the old
 *  response does not say whether a catalogue or a prior payee existed. The
 *  rest are clear only on a pass. */
function legacyChecks(result: "pass" | "block", blocking: SignalView[]): ConditionView[] {
  const trippedDetail = new Map(blocking.map((signal) => [signal.code, signal.detail]));
  return LEGACY_BLOCKING_CODES.map((code) => {
    if (trippedDetail.has(code)) {
      return { code, status: "tripped", reason: null, measured: null, reference: null, detail: trippedDetail.get(code) || null };
    }
    const payee = code === "payto_differs_from_catalog" || code === "payto_differs_from_last_check";
    if (!payee && result === "pass") {
      return { code, status: "clear", reason: null, measured: null, reference: null, detail: null };
    }
    return { code, status: "not_reported", reason: LEGACY_NOT_REPORTED, measured: null, reference: null, detail: null };
  });
}

function summarise(checks: ConditionView[]): ReadoutSummary {
  const tripped = checks.filter((check) => check.status === "tripped").length;
  const clear = checks.filter((check) => check.status === "clear").length;
  return { total: checks.length, tripped, clear, notReported: checks.length - tripped - clear };
}

function readOffer(preflight: Rec, body: Rec, priceUsdc: number | null): OfferView | null {
  if (isRec(preflight.offer)) {
    const offer = preflight.offer;
    const amountAtomic = str(offer.amountAtomic);
    const atomic = amountAtomic !== null && /^\d+$/.test(amountAtomic) ? Number(amountAtomic) / 1e6 : null;
    return {
      scheme: str(offer.scheme),
      network: str(offer.network),
      asset: str(offer.asset),
      payTo: str(offer.payTo),
      amountAtomic,
      priceUsdc: atomic ?? priceUsdc,
      maxTimeoutSeconds: num(offer.maxTimeoutSeconds),
      source: "preflight",
    };
  }
  const payTo = str(body.payTo);
  const network = str(body.network);
  if (!payTo && !network && priceUsdc === null) return null;
  return {
    scheme: null,
    network,
    asset: null,
    payTo,
    amountAtomic: null,
    priceUsdc,
    maxTimeoutSeconds: null,
    source: "verdict",
  };
}

function readProbe(value: unknown): ProbeView | null {
  if (!isRec(value)) return null;
  return {
    reachable: bool(value.reachable),
    respondedWith402: bool(value.respondedWith402),
    challengeParseable: bool(value.challengeParseable),
    httpStatus: num(value.httpStatus),
    latencyMs: num(value.latencyMs),
    integrityScore: num(value.integrityScore),
  };
}

function readEvidence(value: unknown): EvidenceView | null {
  if (!isRec(value)) return null;
  return {
    coverage: num(value.coverage),
    observations: num(value.observations),
    observed: strList(value.observedDimensions),
    missing: strList(value.missingDimensions),
  };
}

function budgetFrom(checks: ConditionView[], blocking: SignalView[]): number | null {
  const check = checks.find((entry) => entry.code === "over_budget");
  if (check?.reference && check.reference.source === "caller_budget") {
    const value = Number(check.reference.value);
    if (Number.isFinite(value)) return value;
  }
  const meta = blocking.find((signal) => signal.code === "over_budget")?.meta;
  return meta ? num(meta.budgetUsdc) : null;
}

function noAnswer(httpStatus: number, body: unknown, forceAdvice?: NoAnswerAdvice): NoAnswerView {
  const error = isRec(body) && isRec(body.error) ? body.error : null;
  let advice: NoAnswerAdvice = forceAdvice ?? "no_result";
  if (!forceAdvice) {
    if (httpStatus === 400) advice = "fix_input";
    else if (httpStatus === 429) advice = "retry_later";
    else if (httpStatus === 0 || httpStatus >= 500) advice = "unavailable";
  }
  return { kind: "no_answer", httpStatus, code: error ? str(error.code) : null, message: error ? str(error.message) : null, advice };
}

/**
 * Read one response. `status` is the HTTP status (0 for a network error or a
 * body that was not JSON); `body` is the parsed JSON, or null.
 */
export function readVerdictView(status: number, body: unknown): VerdictView {
  const ok = status >= 200 && status < 300;
  if (!isRec(body)) return noAnswer(status, body, ok ? "no_result" : undefined);

  const preflight = isRec(body.preflight) ? body.preflight : null;
  const declared = preflight ? str(preflight.result) : null;
  if (!preflight || (declared !== "pass" && declared !== "block")) {
    // Without a preflight result there is no answer. A 2xx without one is a
    // broken or foreign response, never a pass.
    return noAnswer(status, body, ok ? "no_result" : undefined);
  }

  const refusal = !ok;
  const blocking = readSignals(preflight.blocking);
  const notes = readSignals(preflight.notes);
  const apiChecks = readApiChecks(preflight.checks);

  // A refusal is never a pass, and neither is a "pass" that lists a blocking
  // signal or a tripped check: the stricter reading wins.
  let result: "pass" | "block" = declared;
  if (refusal || blocking.length > 0 || apiChecks?.some((check) => check.status === "tripped")) result = "block";

  let checks = apiChecks ?? legacyChecks(result, blocking);
  // A blocking signal the check list does not carry is still shown, tripped.
  const listed = new Set(checks.map((check) => check.code));
  const missing = blocking.filter((signal) => !listed.has(signal.code));
  if (missing.length > 0) {
    checks = [...checks, ...missing.map((signal): ConditionView => ({
      code: signal.code, status: "tripped", reason: null, measured: null, reference: null, detail: signal.detail || null,
    }))];
  }

  const error = isRec(body.error) ? body.error : null;
  const priceUsdc = refusal ? null : num(body.priceUsdc);
  const alerts = readSignals(body.alerts);
  // A refusal carries no price at all; "quoted per request" is a fact about a 2xx probe.
  const priceQuoted = refusal || (
    !alerts.some((alert) => alert.code === "price_not_quoted")
    && !notes.some((note) => note.code === "price_not_quoted")
    && !checks.some((check) => check.code === "over_budget" && check.reason === "price_unknown"));
  const upgrade = !refusal && isRec(body.upgrade)
    ? { endpoint: str(body.upgrade.endpoint), priceUsdc: num(body.upgrade.priceUsdc) }
    : null;

  return {
    kind: refusal ? "refusal" : "verdict",
    httpStatus: status,
    result,
    checks,
    checksSource: apiChecks ? "api" : "legacy",
    summary: summarise(checks),
    blocking,
    notes,
    offer: refusal ? null : readOffer(preflight, body, priceUsdc),
    refusal: refusal ? { code: (error && str(error.code)) ?? `http_${status}`, message: error ? str(error.message) : null } : null,
    resource: str(body.resource),
    // On a verdict and on a refusal that carries a preflight alike.
    probedUrl: str(body.probedUrl),
    method: str(body.method),
    network: refusal ? null : str(body.network),
    payTo: refusal ? null : str(body.payTo),
    priceUsdc,
    priceQuoted,
    budgetUsdc: budgetFrom(checks, blocking),
    probe: refusal ? null : readProbe(body.probe),
    evidence: refusal ? null : readEvidence(body.evidence),
    upgrade,
    meaning: str(preflight.meaning),
    evidenceHash: refusal ? null : str(body.evidenceHash),
    verdictVersion: str(body.verdictVersion),
    policyVersion: str(body.policyVersion),
    signed: bool(body.signed),
    issuedAt: refusal ? null : str(body.issuedAt),
    expiresAt: refusal ? null : str(body.expiresAt),
    evaluatedAt: str(preflight.evaluatedAt) ?? (refusal ? null : str(body.issuedAt)),
  };
}

/** The checks behind one measurement row, and the row's result. */
export type RowStatus = "ok" | "tripped" | "not_reported";

export function rowStatus(view: ReadoutView, codes: readonly string[]): RowStatus {
  const rows = view.checks.filter((check) => codes.includes(check.code));
  if (rows.some((check) => check.status === "tripped")) return "tripped";
  if (rows.length > 0 && rows.every((check) => check.status === "clear")) return "ok";
  return "not_reported";
}

export function findCheck(view: ReadoutView, code: string): ConditionView | null {
  return view.checks.find((check) => check.code === code) ?? null;
}

/** The payee row says "same" only when a comparison ran: status clear with a
 *  reference. Any tripped payee check makes it "differs". */
export function payeeStatus(view: ReadoutView): "differs" | "same" | "not_reported" {
  const payee = view.checks.filter(
    (check) => check.code === "payto_differs_from_catalog" || check.code === "payto_differs_from_last_check",
  );
  if (payee.some((check) => check.status === "tripped")) return "differs";
  if (payee.some((check) => check.status === "clear" && check.reference !== null)) return "same";
  return "not_reported";
}
