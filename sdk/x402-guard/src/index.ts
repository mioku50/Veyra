/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */

export const DEFAULT_VEYRA_VERDICT_URL = "https://agent-commerce-six.vercel.app/api/x402/v1/verdict";

/**
 * How long the guard waits for Veyra by default. Veyra stops reading the
 * seller after 10 s and then answers 502 endpoint_unreachable with a block
 * preflight, so a slow seller gets that refusal well before the guard gives
 * up. A shorter verdictTimeoutMs turns a slow seller into "Veyra unavailable",
 * which onVeyraUnavailable "allow" answers with the raw 402.
 */
export const DEFAULT_VERDICT_TIMEOUT_MS = 20_000;

/** Arc mainnet, the only network the free verdict evaluates. */
export const ARC_MAINNET_NETWORK = "eip155:5042";
/** USDC on Arc mainnet. */
export const ARC_MAINNET_USDC = "0x3600000000000000000000000000000000000000";

export type PreflightSignal = {
  code: string;
  detail: string;
  meta?: Record<string, string | number | null>;
};

export type PreflightCheckStatus = "clear" | "tripped" | "not_reported";

export type PreflightNotReportedReason =
  | "no_catalog_reference"
  | "no_saved_check"
  | "reference_unavailable"
  | "precondition_failed"
  | "price_unknown"
  | "not_applicable";

export type PreflightReferenceSource =
  | "arc_offer_index"
  | "arc_offer_checks"
  | "x402_endpoint_observations"
  | "caller_budget"
  | "arc_mainnet";

/** One evaluated block condition. Defined here so the SDK has no app dependency. */
export type PreflightCheck = {
  code: string;
  status: PreflightCheckStatus;
  reason?: PreflightNotReportedReason | string;
  measured?: string | number | null;
  reference?: { source: PreflightReferenceSource | string; value: string | number; observedAt?: string | null };
  detail?: string;
};

/** The exact Arc accept Veyra evaluated. Addresses are lowercase. */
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
  /** One entry per block condition, in Veyra's fixed order. Absent on older servers. */
  checks?: PreflightCheck[];
  summary?: { total: number; tripped: number; clear: number; notReported: number };
  /** The accept that was evaluated; null on refusals, absent on older servers. */
  offer?: PreflightOffer | null;
  meaning?: string;
  evaluatedAt?: string;
};

export type VeyraVerdictResponse = {
  decision?: string;
  granted?: boolean;
  payTo?: string | null;
  network?: string | null;
  priceUsdc?: number | null;
  postCallVerificationRequired?: boolean;
  preflight?: VerdictPreflight;
  [key: string]: unknown;
};

/** Why Veyra could not answer. Only these make `onVeyraUnavailable` apply. */
export type VeyraUnavailableReason =
  | "network_error"
  | "timeout"
  | "server_error"
  | "rate_limited"
  | "security_challenge"
  | "unparseable_body";

export type GuardedFetchOptions = {
  budgetUsdc: number;
  verdictUrl?: string;
  /**
   * What to do when Veyra cannot answer (network error, timeout, 5xx, 429,
   * a security challenge page or an unreadable body). "allow" returns the raw,
   * unfiltered 402: it is fail-open. A refusal from Veyra (any other 4xx, or a
   * 5xx whose JSON body carries a block preflight, such as 502
   * endpoint_unreachable) is a block whatever this says.
   */
  onVeyraUnavailable?: "block" | "allow";
  /**
   * @deprecated The guard always checks the real request method. When set and
   * different from it, the guard blocks instead of checking another endpoint.
   */
  method?: "GET" | "POST";
  verdictHeaders?: Record<string, string>;
  /** Defaults to DEFAULT_VERDICT_TIMEOUT_MS (20 s). Keep it above 10 s, Veyra's own limit for the seller. */
  verdictTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Called with the full verdict on pass, before the filtered 402 is returned. */
  onVerdict?: (verdict: VeyraVerdictResponse) => void;
};

export class VeyraBlockedError extends Error {
  readonly resource: string;
  readonly method: string;
  readonly blocking: PreflightSignal[];
  readonly notes: PreflightSignal[];
  readonly checks: PreflightCheck[];
  readonly unavailable: boolean;
  /** Set when `unavailable` is true. */
  readonly unavailableReason?: VeyraUnavailableReason;
  /** HTTP status of Veyra's answer, when it answered with a refusal or an error status. */
  readonly status?: number;
  /** Veyra's error.code when it refused the check (for example arc_mainnet_not_offered). */
  readonly refusalCode?: string;
  readonly verdict?: VeyraVerdictResponse;

  constructor(input: {
    message: string;
    resource: string;
    method: string;
    blocking: PreflightSignal[];
    notes?: PreflightSignal[];
    checks?: PreflightCheck[];
    unavailable?: boolean;
    unavailableReason?: VeyraUnavailableReason;
    status?: number;
    refusalCode?: string;
    verdict?: VeyraVerdictResponse;
  }) {
    super(input.message);
    this.name = "VeyraBlockedError";
    this.resource = input.resource;
    this.method = input.method;
    this.blocking = input.blocking;
    this.notes = input.notes ?? [];
    this.checks = input.checks ?? [];
    this.unavailable = input.unavailable ?? false;
    this.unavailableReason = input.unavailableReason;
    this.status = input.status;
    this.refusalCode = input.refusalCode;
    this.verdict = input.verdict;
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The URL fetch requested for this input, as the URL parser reads it. Veyra is
 * asked about that URL, not the text as written: a string that ends in a
 * Unicode space such as U+00A0 is requested with it percent-encoded into the
 * path, so the text and the trimmed URL are two different routes.
 */
function requestedUrl(input: RequestInfo | URL): string {
  const raw = input instanceof Request ? input.url : String(input);
  try {
    return new URL(raw).href;
  } catch {
    return raw;
  }
}

function realMethod(input: RequestInfo | URL, init: RequestInit | undefined): string {
  return (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
}

function callerSignal(input: RequestInfo | URL, init: RequestInit | undefined): AbortSignal | undefined {
  return init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined;
}

function combineSignals(list: AbortSignal[]): AbortSignal {
  if (list.length === 1) return list[0]!;
  if (typeof AbortSignal.any === "function") return AbortSignal.any(list);
  const controller = new AbortController();
  for (const signal of list) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

function signals(list: PreflightSignal[] | undefined): PreflightSignal[] {
  return Array.isArray(list)
    ? list.filter((item) => isObject(item) && typeof item.code === "string")
    : [];
}

function checksOf(preflight: VerdictPreflight | null | undefined): PreflightCheck[] {
  return Array.isArray(preflight?.checks) ? preflight.checks.filter(isObject) as PreflightCheck[] : [];
}

/**
 * What a preflight whose result says pass still reports as tripped: entries in
 * `blocking`, checks whose status is tripped, or a summary that counts one.
 * Any of them makes the answer a block. Veyra never sends such an answer; a
 * stale, buggy or self-hosted verdictUrl could.
 */
function trippedOnPass(preflight: VerdictPreflight): PreflightSignal[] {
  if (Array.isArray(preflight.blocking) && preflight.blocking.length > 0) {
    const listed = signals(preflight.blocking);
    return listed.length > 0 ? listed : [{ code: "blocked", detail: "Veyra's answer says pass but its blocking list is not empty." }];
  }
  const fromChecks = checksOf(preflight)
    .filter((check) => check.status === "tripped")
    .map((check): PreflightSignal => ({
      code: typeof check.code === "string" ? check.code : "blocked",
      detail: typeof check.detail === "string" ? check.detail : "Veyra's answer says pass but marks this check tripped.",
    }));
  if (fromChecks.length > 0) return fromChecks;
  const counted = isObject(preflight.summary) ? preflight.summary.tripped : undefined;
  return typeof counted === "number" && counted > 0
    ? [{ code: "blocked", detail: "Veyra's answer says pass but its summary counts a tripped check." }]
    : [];
}

function isVerdictPreflight(value: unknown): value is VerdictPreflight {
  return isObject(value) && (value.result === "pass" || value.result === "block")
    && Array.isArray(value.blocking);
}

class Unavailable extends Error {
  constructor(readonly reason: VeyraUnavailableReason, detail: string, readonly status?: number) {
    super(detail);
  }
}

class Refused extends Error {
  constructor(readonly status: number, readonly body: Json) {
    super(`verdict_http_${status}`);
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * A 5xx body that is Veyra's own refusal: JSON carrying a block preflight, as
 * 502 endpoint_unreachable does. Null for anything else, which leaves the 5xx
 * meaning "Veyra could not answer".
 */
async function serverRefusalBody(res: Response): Promise<Json | null> {
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch (error) {
    if (isAbort(error)) throw error;
    return null;
  }
  return isObject(body) && isVerdictPreflight(body.preflight) && body.preflight.result === "block" ? body : null;
}

/** Reads Veyra's answer. Throws Unavailable or Refused; returns a verdict only on 2xx. */
async function readVerdict(res: Response): Promise<VeyraVerdictResponse> {
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (res.status === 403 && (res.headers.has("x-vercel-mitigated") || contentType.includes("text/html"))) {
    throw new Unavailable("security_challenge", "Veyra answered with a security challenge page", 403);
  }
  if (res.status === 429) throw new Unavailable("rate_limited", "Veyra rate limited the check", 429);
  const twoHundred = res.status >= 200 && res.status < 300;
  const fourHundred = res.status >= 400 && res.status < 500;
  if (!twoHundred && !fourHundred) {
    /* Veyra could not reach the seller (502 endpoint_unreachable) and says so
       with a block preflight. That is a fact about the seller, not Veyra
       being down: the agent has just had a 402 from it, so a seller that drops
       or stalls Veyra's probe must not get the fail-open path. */
    const refusal = res.status >= 500 ? await serverRefusalBody(res) : null;
    if (refusal) throw new Refused(res.status, refusal);
    throw new Unavailable("server_error", `Veyra answered HTTP ${res.status}`, res.status);
  }
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new Unavailable("unparseable_body", `Veyra answered HTTP ${res.status} with a body that is not JSON`, res.status);
  }
  if (!isObject(body)) {
    throw new Unavailable("unparseable_body", `Veyra answered HTTP ${res.status} with a body that is not a JSON object`, res.status);
  }
  if (fourHundred) throw new Refused(res.status, body);
  if (!isVerdictPreflight(body.preflight)) {
    throw new Unavailable("unparseable_body", "Veyra's answer carries no readable preflight", res.status);
  }
  return body as VeyraVerdictResponse;
}

// ---- reading and rebuilding the seller's 402 ----

function decodeChallengeHeader(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try { return JSON.parse(trimmed); } catch { return null; }
  }
  try {
    const normalised = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function encodeChallengeHeader(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The keys a challenge may list its accepts under. Both are rewritten on release. */
const ACCEPT_LISTS = ["accepts", "paymentRequirements"] as const;

/** The accepts a JSON body lists, as the server reads them; null when it lists none. */
function bodyAcceptsOf(challenge: Json): Json[] | null {
  for (const key of ACCEPT_LISTS) {
    const list = challenge[key];
    if (Array.isArray(list)) return list.filter(isObject);
  }
  return null;
}

/** The challenge with each accept list it has replaced by the one verified accept, or by none. */
function withOnly(challenge: Json, accept: Json | null): Json {
  const out: Json = { ...challenge };
  for (const key of ACCEPT_LISTS) {
    if (key in challenge) out[key] = accept ? [accept] : [];
  }
  return out;
}

function lower(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Every amount an accept states. x402 v2 clients sign `amount` and v1 clients
 * `maxAmountRequired`, so both count. null when one of them is present but is
 * neither a string nor a number.
 */
function amountsOf(accept: Json): string[] | null {
  const amounts: string[] = [];
  for (const field of ["amount", "maxAmountRequired"] as const) {
    const raw = accept[field];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "number") amounts.push(String(raw));
    else if (typeof raw === "string") amounts.push(raw.trim());
    else return null;
  }
  return amounts;
}

/** The figures an accept states, for counting offers: one figure when they agree. */
function amountKey(accept: Json): string {
  const amounts = amountsOf(accept);
  if (amounts === null) return "unreadable";
  return [...new Set(amounts.map((amount) => atomic(amount)?.toString() ?? amount))].join("|");
}

function atomic(value: string): bigint | null {
  return /^\d{1,40}$/.test(value) ? BigInt(value) : null;
}

function sameAmount(a: string, b: string): boolean {
  const left = atomic(a);
  const right = atomic(b);
  return left !== null && right !== null ? left === right : a !== "" && a === b;
}

type ExpectedOffer = {
  scheme: string;
  network: string;
  asset: string;
  payTo: string;
  /** null: any amount up to `maxAtomic` (the endpoint was quoted 0 for the empty probe). */
  amountAtomic: string | null;
  maxAtomic: bigint;
  /** The window Veyra evaluated; null when its answer names none (older servers). */
  maxTimeoutSeconds: number | null;
};

/**
 * A window a client can sign as written: a whole number of seconds above 0,
 * as a JSON number. x402 clients add maxTimeoutSeconds to the current time
 * (@x402/evm: validBefore = now + maxTimeoutSeconds), so text would be joined
 * to it instead, and the authorization signed would outlive the window read.
 */
function signableWindow(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * The offer to release, or why none can be. On a current server it is
 * preflight.offer, and that must be an Arc mainnet USDC "exact" offer, the
 * only kind the free verdict evaluates, on the network the verdict names. It
 * must agree with the verdict's own payTo and priceUsdc, which describe the
 * same accept, and stay within the budget. A verdict that names another
 * network, asset or scheme, two payees or two prices, or an offer above the
 * budget, releases nothing: the guard does not rely on one honest server to
 * keep the caller's budget.
 */
function expectedOffer(verdict: VeyraVerdictResponse, budgetUsdc: number): ExpectedOffer | GuardFailure {
  const budget = Number.isFinite(budgetUsdc) && budgetUsdc > 0 ? budgetUsdc : 0;
  const maxAtomic = BigInt(Math.floor(budget * 1_000_000 + 1e-6));
  const noOffer: GuardFailure = { code: "challenge_mismatch", detail: "Veyra's verdict names no offer to compare the 402 with." };
  const offer = verdict.preflight?.offer;
  const payTo = lower(verdict.payTo);
  const price = typeof verdict.priceUsdc === "number" && Number.isFinite(verdict.priceUsdc) ? verdict.priceUsdc : null;
  if (verdict.network !== undefined && verdict.network !== null && lower(verdict.network) !== ARC_MAINNET_NETWORK) {
    return {
      code: "challenge_mismatch",
      detail: `Veyra's verdict names a network other than Arc mainnet (${ARC_MAINNET_NETWORK}), the only one the free verdict evaluates.`,
      meta: { network: lower(verdict.network) || null },
    };
  }
  let expected: ExpectedOffer;
  if (isObject(offer)) {
    if (lower(offer.scheme) !== "exact" || lower(offer.network) !== ARC_MAINNET_NETWORK || lower(offer.asset) !== ARC_MAINNET_USDC) {
      return {
        code: "challenge_mismatch",
        detail: `Veyra's verdict names an offer that is not the Arc mainnet USDC "exact" offer (${ARC_MAINNET_NETWORK}, ${ARC_MAINNET_USDC}) the free verdict evaluates.`,
        meta: { scheme: lower(offer.scheme) || null, network: lower(offer.network) || null, asset: lower(offer.asset) || null },
      };
    }
    const amount = typeof offer.amountAtomic === "string" ? offer.amountAtomic.trim() : "";
    if (!lower(offer.payTo) || !amount) return noOffer;
    const window = offer.maxTimeoutSeconds;
    if (window !== undefined && window !== null && !signableWindow(window)) {
      return {
        code: "challenge_mismatch",
        detail: "Veyra's verdict names a maxTimeoutSeconds in preflight.offer that is not a whole number of seconds, so no window can be checked.",
      };
    }
    expected = {
      scheme: lower(offer.scheme),
      network: lower(offer.network),
      asset: lower(offer.asset),
      payTo: lower(offer.payTo),
      amountAtomic: atomic(amount) === 0n ? null : amount,
      maxAtomic,
      maxTimeoutSeconds: signableWindow(window) ? window : null,
    };
    if (payTo && payTo !== expected.payTo) {
      return {
        code: "challenge_mismatch",
        detail: "Veyra's verdict names one payee in preflight.offer and another in payTo, so the offer it evaluated cannot be told apart.",
        meta: { offerPayTo: expected.payTo, payTo },
      };
    }
    const offered = expected.amountAtomic === null ? null : atomic(expected.amountAtomic);
    if (offered !== null && price !== null && price > 0 && offered !== BigInt(Math.round(price * 1_000_000))) {
      return {
        code: "challenge_mismatch",
        detail: "Veyra's verdict states one amount in preflight.offer and another in priceUsdc, so the offer it evaluated cannot be told apart.",
        meta: { amountAtomic: expected.amountAtomic, priceUsdc: price },
      };
    }
  } else {
    // Older servers send no offer: fall back to the verdict's own fields.
    if (!payTo || price === null || price < 0) return noOffer;
    const amount = String(Math.round(price * 1_000_000));
    expected = {
      scheme: "exact",
      network: ARC_MAINNET_NETWORK,
      asset: ARC_MAINNET_USDC,
      payTo,
      amountAtomic: amount === "0" ? null : amount,
      maxAtomic,
      maxTimeoutSeconds: null,
    };
  }
  if (expected.amountAtomic !== null) {
    const value = atomic(expected.amountAtomic);
    if (value === null || value > maxAtomic) {
      return {
        code: "challenge_mismatch",
        detail: `The offer Veyra evaluated asks ${expected.amountAtomic} atomic USDC, above your budget of ${maxAtomic} atomic USDC.`,
        meta: { amountAtomic: expected.amountAtomic, budgetAtomic: maxAtomic.toString() },
      };
    }
  }
  return expected;
}

/**
 * Whether a client signing this accept pays exactly what Veyra evaluated. Every
 * amount the accept states must be the evaluated amount (or, after a zero
 * quote, any amount), because which one is signed depends on the client, and
 * every one must be a plain decimal figure within the budget. Its window must
 * be one a client signs as written, and the one Veyra evaluated when it names
 * one.
 */
function matches(accept: Json, expected: ExpectedOffer): boolean {
  if (lower(accept.scheme) !== expected.scheme) return false;
  if (lower(accept.network) !== expected.network) return false;
  if (lower(accept.asset) !== expected.asset) return false;
  if (lower(accept.payTo) !== expected.payTo) return false;
  if (!signableWindow(accept.maxTimeoutSeconds)) return false;
  if (expected.maxTimeoutSeconds !== null && accept.maxTimeoutSeconds !== expected.maxTimeoutSeconds) return false;
  const amounts = amountsOf(accept);
  if (amounts === null || amounts.length === 0) return false;
  return amounts.every((amount) => {
    const value = atomic(amount);
    if (value === null || value > expected.maxAtomic) return false;
    return expected.amountAtomic === null || sameAmount(amount, expected.amountAtomic);
  });
}

/** Distinct Arc mainnet USDC (payee, amount) pairs a client could sign. */
function arcPairs(accepts: Json[]): string[] {
  const pairs = new Set<string>();
  for (const accept of accepts) {
    if (lower(accept.network) !== ARC_MAINNET_NETWORK || lower(accept.asset) !== ARC_MAINNET_USDC) continue;
    if (lower(accept.scheme) !== "exact") continue;
    pairs.add(`${lower(accept.payTo)}:${amountKey(accept)}`);
  }
  return [...pairs];
}

type GuardFailure = {
  code: "challenge_unreadable" | "challenge_mismatch";
  detail: string;
  meta?: PreflightSignal["meta"];
};

/**
 * Keeps only the accept Veyra evaluated. Returns the rebuilt 402, or the reason
 * it cannot be released. Fails closed: a PAYMENT-REQUIRED header the guard
 * cannot read is never passed through, and every channel it releases (the
 * header for x402 v2 clients, the body for v1 clients) holds the verified
 * accept or none.
 */
async function releaseVerifiedAccept(upstream: Response, verdict: VeyraVerdictResponse, budgetUsdc: number)
  : Promise<Response | GuardFailure> {
  const headerName = "payment-required";
  const headerValue = upstream.headers.get(headerName);
  let headerChallenge: Json | null = null;
  let headerAccepts: Json[] | null = null;
  if (headerValue !== null && headerValue.trim() !== "") {
    const decoded = decodeChallengeHeader(headerValue);
    if (!isObject(decoded) || !Array.isArray(decoded.accepts)) {
      return {
        code: "challenge_unreadable",
        detail: "The seller's PAYMENT-REQUIRED header is not a base64 JSON challenge with an accepts array, so what an x402 v2 client would sign there cannot be checked.",
      };
    }
    headerChallenge = decoded;
    headerAccepts = decoded.accepts.filter(isObject);
  }
  const bodyText = await upstream.text();
  let bodyChallenge: Json | null = null;
  if (bodyText.trim()) {
    try {
      const parsed: unknown = JSON.parse(bodyText);
      bodyChallenge = isObject(parsed) ? parsed : null;
    } catch {
      bodyChallenge = null;
    }
  }
  const bodyAccepts = bodyChallenge ? bodyAcceptsOf(bodyChallenge) : null;
  if (!headerAccepts && !bodyAccepts) {
    return {
      code: "challenge_unreadable",
      detail: "The seller's 402 carries no readable accepts in the PAYMENT-REQUIRED header or the body.",
    };
  }
  const expected = expectedOffer(verdict, budgetUsdc);
  if ("code" in expected) return expected;

  const pairs = arcPairs([...(headerAccepts ?? []), ...(bodyAccepts ?? [])]);
  if (pairs.length > 1) {
    return {
      code: "challenge_mismatch",
      detail: `The seller's 402 carries ${pairs.length} different Arc mainnet USDC offers; Veyra evaluated one.`,
      meta: { offers: pairs.length, payees: [...new Set(pairs.map((pair) => pair.split(":")[0]))].join(",") },
    };
  }

  // The header is what an x402 v2 client reads; the body is the v1 form.
  const headerMatch = headerAccepts?.find((accept) => matches(accept, expected)) ?? null;
  const bodyMatch = bodyAccepts?.find((accept) => matches(accept, expected)) ?? null;
  if (headerAccepts ? !headerMatch : !bodyMatch) {
    return {
      code: "challenge_mismatch",
      detail: "No accept in the seller's 402 matches the scheme, network, asset, payee and amount Veyra evaluated. Every amount an accept states (amount and maxAmountRequired) must be that amount, and its maxTimeoutSeconds must be a whole number of seconds written as a number, the one Veyra evaluated.",
      meta: {
        payTo: expected.payTo,
        amountAtomic: expected.amountAtomic ?? "0",
        network: expected.network,
        maxTimeoutSeconds: expected.maxTimeoutSeconds,
      },
    };
  }

  /* Re-encoding the seller's values can fail where decoding them did not:
     JSON.parse reads a challenge nested thousands of levels deep, and
     JSON.stringify runs out of stack on it. That is a 402 the guard cannot
     rebuild, so it is refused like one it cannot read, never thrown as
     another error a caller might take for Veyra being unavailable. */
  let releasedHeader: string | null = null;
  let outBody = bodyText;
  try {
    if (headerChallenge) releasedHeader = encodeChallengeHeader(withOnly(headerChallenge, headerMatch));
    if (bodyChallenge && ACCEPT_LISTS.some((key) => key in bodyChallenge)) {
      // Filtered even when its list is unreadable, so no other accept survives in it.
      outBody = JSON.stringify(withOnly(bodyChallenge, bodyMatch));
    }
  } catch {
    return {
      code: "challenge_unreadable",
      detail: "The seller's 402 cannot be rebuilt to hold only the evaluated accept (it is nested too deeply to re-encode), so nothing is released.",
    };
  }

  const headers = new Headers(upstream.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  if (releasedHeader !== null) {
    headers.set(headerName, releasedHeader);
  } else {
    // A blank header carries nothing to check; it is not passed through either.
    headers.delete(headerName);
  }
  return new Response(outBody === "" ? null : outBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

// ---- the guard ----

function guardBlock(input: {
  message: string;
  resource: string;
  method: string;
  code: string;
  detail: string;
  meta?: PreflightSignal["meta"];
  verdict?: VeyraVerdictResponse;
}): VeyraBlockedError {
  return new VeyraBlockedError({
    message: input.message,
    resource: input.resource,
    method: input.method,
    blocking: [{ code: input.code, detail: input.detail, ...(input.meta ? { meta: input.meta } : {}) }],
    notes: signals(input.verdict?.preflight?.notes),
    checks: checksOf(input.verdict?.preflight),
    verdict: input.verdict,
  });
}

function hasCredentials(resource: string): boolean {
  try {
    const url = new URL(resource);
    return url.username !== "" || url.password !== "";
  } catch {
    return false;
  }
}

/**
 * fetch that asks Veyra before an x402 payment. Non-402 answers pass through.
 * On a 402 it requests Veyra's free verdict and:
 * - on pass, returns a rebuilt 402 holding only the Arc accept Veyra evaluated;
 * - on block or a refusal (any 4xx, or a 5xx carrying a block preflight), throws VeyraBlockedError;
 * - when Veyra cannot answer, throws (default) or returns the raw 402 ("allow").
 */
export async function guardedFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options: GuardedFetchOptions,
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const upstream = await fetchFn(input, init);
  if (upstream.status !== 402) return upstream;

  const resource = requestedUrl(input);
  const method = realMethod(input, init);
  const verdictUrl = options.verdictUrl ?? DEFAULT_VEYRA_VERDICT_URL;
  const failMode = options.onVeyraUnavailable ?? "block";

  if (options.method && options.method !== method) {
    // A verdict for another method is a verdict for another endpoint.
    throw guardBlock({
      message: `The request is ${method} but the guard was told to check ${options.method}; payment is blocked.`,
      resource,
      method,
      code: "method_unsupported",
      detail: `options.method (${options.method}) differs from the request method (${method}).`,
    });
  }
  if (method !== "GET" && method !== "POST") {
    throw guardBlock({
      message: `Veyra checks only GET and POST endpoints; ${method} ${resource} was not checked.`,
      resource,
      method,
      code: "method_unsupported",
      detail: `Veyra checks only GET and POST x402 endpoints, not ${method}.`,
    });
  }
  if (hasCredentials(resource)) {
    throw guardBlock({
      message: "The resource URL carries credentials; Veyra was not asked and payment is blocked.",
      resource,
      method,
      code: "resource_credentials_unsupported",
      detail: "Remove the user:password part from the URL before checking it.",
    });
  }

  const caller = callerSignal(input, init);
  const timeout = AbortSignal.timeout(options.verdictTimeoutMs ?? DEFAULT_VERDICT_TIMEOUT_MS);
  const signal = combineSignals(caller ? [caller, timeout] : [timeout]);

  let verdict: VeyraVerdictResponse;
  try {
    const res = await fetchFn(verdictUrl, {
      method: "POST",
      headers: {
        ...options.verdictHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ resource, method, budgetUsdc: options.budgetUsdc }),
      signal,
    });
    verdict = await readVerdict(res);
  } catch (error) {
    // The caller cancelled: that is not Veyra being unavailable, and never a reason to pay.
    if (caller?.aborted) throw caller.reason ?? error;
    if (error instanceof Refused) {
      const body = error.body;
      const refusal = isObject(body.error) ? body.error : {};
      const refusalCode = typeof refusal.code === "string" ? refusal.code : `verdict_http_${error.status}`;
      const refusalMessage = typeof refusal.message === "string"
        ? refusal.message
        : `Veyra refused the check (HTTP ${error.status}).`;
      const preflight = isVerdictPreflight(body.preflight) ? body.preflight : null;
      const fromPreflight = signals(preflight?.blocking);
      throw new VeyraBlockedError({
        message: `Veyra refused to clear ${method} ${resource}: ${refusalCode}.`,
        resource,
        method,
        blocking: fromPreflight.length > 0 ? fromPreflight : [{ code: refusalCode, detail: refusalMessage }],
        notes: signals(preflight?.notes),
        checks: checksOf(preflight),
        status: error.status,
        refusalCode,
        verdict: body as VeyraVerdictResponse,
      });
    }
    let reason: VeyraUnavailableReason;
    let detail: string;
    let status: number | undefined;
    if (error instanceof Unavailable) {
      reason = error.reason;
      detail = error.message;
      status = error.status;
    } else if (timeout.aborted) {
      reason = "timeout";
      detail = "Veyra did not answer in time";
    } else {
      reason = "network_error";
      detail = `Veyra could not be reached (${error instanceof Error ? error.message : "unknown error"})`;
    }
    if (failMode === "allow") return upstream;
    throw new VeyraBlockedError({
      message: `Veyra preflight unavailable (${reason}); failing closed before payment.`,
      resource,
      method,
      blocking: [{ code: "veyra_unavailable", detail: `${detail}.`, meta: { reason } }],
      unavailable: true,
      unavailableReason: reason,
      status,
    });
  }

  const preflight = verdict.preflight!;
  const tripped = preflight.result === "block" ? [] : trippedOnPass(preflight);
  if (preflight.result === "block" || tripped.length > 0) {
    const blocking = signals(preflight.blocking);
    const reported = blocking.length > 0 ? blocking : tripped;
    const details = reported.map((item) => item.code).join(", ") || "blocked";
    throw new VeyraBlockedError({
      message: preflight.result === "block"
        ? `Veyra preflight blocked payment to ${resource}: ${details}.`
        : `Veyra's answer for ${resource} says pass but reports a tripped check (${details}); payment is blocked.`,
      resource,
      method,
      blocking: reported.length > 0 ? reported : [{ code: "blocked", detail: "Veyra returned block without a reason." }],
      notes: signals(preflight.notes),
      checks: checksOf(preflight),
      verdict,
    });
  }

  const released = await releaseVerifiedAccept(upstream, verdict, options.budgetUsdc);
  if (!(released instanceof Response)) {
    throw guardBlock({
      message: `Veyra found no reason to block ${resource}, but the seller's 402 does not hold the offer Veyra evaluated: ${released.code}.`,
      resource,
      method,
      code: released.code,
      detail: released.detail,
      meta: released.meta,
      verdict,
    });
  }
  options.onVerdict?.(verdict);
  return released;
}

export function createGuardedFetch(options: GuardedFetchOptions): typeof fetch {
  return (input, init) => guardedFetch(input, init, options);
}
