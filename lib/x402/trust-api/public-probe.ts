/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { isAddress, zeroAddress } from "viem";
import { readCircleCatalogue } from "../../discovery/catalogues.ts";
import { readAcceptAmount, type ChallengeChannels } from "../../providers/x402-probe.ts";
import { ARC_MAINNET_CHAIN_ID, ARC_MAINNET_NETWORK, ARC_MAINNET_USDC_ADDRESS } from "../../wallet/arc.ts";
import {
  normalizeResourceUrl,
  parseProbeMethod,
  readAccept,
  readX402Challenge,
  sellerSeconds,
  selectBaselineAccept,
  TrustApiError,
  type ObservedAccept,
  type ProbeMethod,
} from "./resource.ts";
import { buildRefusalPreflight, type ArcOfferInput } from "./preflight.ts";

const METHOD_CACHE_MS = 5 * 60_000;
const CATALOGUE_TIMEOUT_MS = 3_500;
type MethodSnapshot = {
  expiresAt: number;
  methods: Promise<Map<string, Set<ProbeMethod>>>;
};
let methodSnapshot: MethodSnapshot | undefined;

/** Share one bounded read per instance. No caller URL is sent to the catalogue. */
async function circleMethod(resource: string): Promise<ProbeMethod | null> {
  if (!methodSnapshot || methodSnapshot.expiresAt <= Date.now()) {
    const deadline = AbortSignal.timeout(CATALOGUE_TIMEOUT_MS);
    const methods = readCircleCatalogue({
      networks: [ARC_MAINNET_NETWORK],
      fetchImpl: (url, init) => fetch(url, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
      }),
    }).then(({ offers }) => {
      const byResource = new Map<string, Set<ProbeMethod>>();
      for (const offer of offers) {
        let key: string;
        try {
          key = normalizeResourceUrl(offer.resource);
        } catch (error) {
          if (error instanceof TrustApiError) continue;
          throw error;
        }
        const methodsForResource = byResource.get(key) ?? new Set<ProbeMethod>();
        methodsForResource.add(offer.method);
        byResource.set(key, methodsForResource);
      }
      return byResource;
    }).catch(() => new Map<string, Set<ProbeMethod>>());
    methodSnapshot = { expiresAt: Date.now() + METHOD_CACHE_MS, methods };
  }
  const methods = (await methodSnapshot.methods).get(resource);
  return methods?.size === 1 ? [...methods][0] : null;
}

function isArcPaymentOption(accept: ObservedAccept): boolean {
  return accept.network.toLowerCase() === ARC_MAINNET_NETWORK
    && accept.asset.toLowerCase() === ARC_MAINNET_USDC_ADDRESS
    && accept.scheme === "exact"
    && accept.priceUsdc !== null
    && isAddress(accept.payTo)
    && accept.payTo.toLowerCase() !== zeroAddress;
}

/**
 * What the public verdict scores: an Arc mainnet USDC "exact" offer whose
 * window a client signs as it is read, a whole number of seconds written as a
 * JSON number (see sellerSeconds). Any other window leaves the accept
 * unscored, and the offer census counts it as an offer that cannot be read.
 */
function isScorableArcOffer(accept: ObservedAccept): boolean {
  return isArcPaymentOption(accept) && accept.maxTimeoutSeconds !== null;
}

function cheapestFirst(accepts: Record<string, unknown>[], keep: (accept: ObservedAccept) => boolean): Record<string, unknown>[] {
  return accepts
    .map((raw) => ({ raw, accept: readAccept(raw) }))
    .filter(({ accept }) => keep(accept))
    .sort((a, b) => (a.accept.priceUsdc ?? 0) - (b.accept.priceUsdc ?? 0))
    .map(({ raw }) => raw);
}

/** The Arc mainnet USDC accepts the Arc index compares with a listing. A
 *  different asset on the same chain must never supply the USDC price, even
 *  for the same payee. */
export function arcPaymentOptions(accepts: Record<string, unknown>[]): Record<string, unknown>[] {
  return cheapestFirst(accepts, isArcPaymentOption);
}

/** What the public verdict may score, in the initial read and in the scored
 *  probe alike (see isScorableArcOffer). */
export function scorableArcOffers(accepts: Record<string, unknown>[]): Record<string, unknown>[] {
  return cheapestFirst(accepts, isScorableArcOffer);
}

export type ArcOfferPair = { payTo: string; amountAtomic: string };

/**
 * The scorable Arc mainnet USDC accepts only, as (payee, amount) pairs.
 * @deprecated Counts too little to stand for the offers in a 402: use arcOffersIn.
 */
export function arcOfferPairs(accepts: ObservedAccept[]): ArcOfferPair[] {
  return accepts.filter(isArcPaymentOption).map((accept) => ({
    payTo: accept.payTo.toLowerCase(),
    amountAtomic: accept.amountAtomic,
  }));
}

/**
 * Whether an x402 client could read this network as Arc mainnet. The CAIP-2
 * id is the only name it has: @x402/evm 2.6.0 lists no v1 alias for chain 5042
 * (EVM_NETWORK_CHAIN_ID_MAP), and its v2 client reads any "eip155:<n>" with
 * parseInt, so "eip155:05042" signs on Arc mainnet as well.
 */
export function isArcMainnetNetwork(network: unknown): boolean {
  if (typeof network !== "string") return false;
  const value = network.trim().toLowerCase();
  if (value === ARC_MAINNET_NETWORK) return true;
  /* [\s\S], not ".": parseInt reads "5042\nx" as 5042 too. */
  const chain = /^eip155:([\s\S]*)$/.exec(value);
  return chain !== null && Number.parseInt(chain[1], 10) === ARC_MAINNET_CHAIN_ID;
}

/** The text String() gives one JSON value that is not a list, or null when String() would throw. */
function scalarText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "object") {
    return Object.prototype.hasOwnProperty.call(value, "toString") ? null : "[object Object]";
  }
  return null;
}

/**
 * The text a JavaScript x402 client reads from a seller value when it coerces
 * it, as String() or a RegExp test does: a list reads as its entries joined
 * with commas, so ["eip155:5042"] reads "eip155:5042", however deeply the
 * lists nest. Null when coercing it would throw (an object with its own
 * toString, which JSON cannot make a function), so no client can sign it.
 * Nothing the seller wrote is called.
 *
 * The lists are walked with a stack of their own, not by recursion, so no
 * nesting depth is read past: a cut-off would leave an accept that a client
 * coerces to Arc mainnet out of the offer census. Where String() itself runs
 * out of stack the text is still read, which only ever counts an accept no
 * client can sign. The text is a small multiple of the JSON it comes from at
 * most ("{}" reads "[object Object]"), and the probe caps that JSON.
 */
export function clientReadText(value: unknown): string | null {
  if (!Array.isArray(value)) return scalarText(value);
  const out: string[] = [];
  const stack: Array<{ list: unknown[]; next: number }> = [{ list: value, next: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.list.length) {
      stack.pop();
      continue;
    }
    const index = frame.next;
    frame.next += 1;
    if (index > 0) out.push(",");
    const item = frame.list[index];
    /* Array.prototype.join reads null and undefined entries as "". */
    if (item === null || item === undefined) continue;
    if (Array.isArray(item)) {
      stack.push({ list: item, next: 0 });
      continue;
    }
    const text = scalarText(item);
    if (text === null) return null;
    out.push(text);
  }
  return out.join("");
}

function arcOfferFrom(raw: Record<string, unknown>, x402Version: number | null): ArcOfferInput {
  const text = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
  const payTo = text(raw.payTo);
  const readablePayTo = /^0x[0-9a-f]{40}$/.test(payTo) ? payTo : "";
  const amount = readAcceptAmount(raw, x402Version);
  /* The window a client signs is now + maxTimeoutSeconds (see sellerSeconds). */
  const window = raw.maxTimeoutSeconds === undefined || raw.maxTimeoutSeconds === null
    ? "that states no maxTimeoutSeconds"
    : sellerSeconds(raw.maxTimeoutSeconds) !== null
      ? null
      : typeof raw.maxTimeoutSeconds === "string"
        ? "whose maxTimeoutSeconds is text, not a number"
        : "whose maxTimeoutSeconds is not a whole number of seconds above 0";
  const problems = [
    ...(readablePayTo ? [] : [payTo ? "whose payee is not an address" : "that names no payee"]),
    ...(amount.readable ? [] : [amount.reason === "states no amount" ? "that states no amount" : `whose ${amount.reason}`]),
    ...(window ? [window] : []),
  ];
  const subject = readablePayTo ? `an Arc accept to ${readablePayTo}` : "an Arc accept";
  return {
    payTo: readablePayTo,
    asset: text(raw.asset),
    scheme: text(raw.scheme),
    amountAtomic: amount.readable ? amount.atomic : "",
    ...(problems.length > 0 ? { unreadable: `${subject} ${problems.join(" and ")}` } : {}),
  };
}

/**
 * Every Arc mainnet accept a client could be asked to sign, from the
 * PAYMENT-REQUIRED header and the body together, whatever its scheme, asset,
 * amount notation or address checksum, and whatever type its network is
 * written as (see clientReadText). An accept whose payee, amount or window
 * cannot be read, and a channel that cannot be read at all, are kept as
 * unreadable offers rather than dropped: the preflight blocks on them.
 */
export function arcOffersIn(
  channels: ChallengeChannels | null | undefined,
  options: { unreadableChannels?: boolean } = {},
): ArcOfferInput[] {
  if (!channels) return [];
  const offers: ArcOfferInput[] = [];
  for (const channel of [channels.header, channels.body]) {
    if (!channel) continue;
    if (channel.unreadable) {
      if (options.unreadableChannels !== false) {
        offers.push({ payTo: "", asset: "", scheme: "", amountAtomic: "", unreadable: channel.unreadable });
      }
      continue;
    }
    for (const raw of channel.accepts) {
      if (isArcMainnetNetwork(clientReadText(raw.network))) offers.push(arcOfferFrom(raw, channel.x402Version));
    }
  }
  return offers;
}

/** What the version and selection checks need of the accept that was evaluated. Addresses lowercased. */
export type EvaluatedOffer = { scheme: string; network: string; asset: string; payTo: string; amountAtomic: string };

/** The first accept a client would sign in the challenge it reads, when that is not the evaluated offer. */
export type OtherAcceptFirst = {
  network: string | null;
  asset: string | null;
  payTo: string | null;
  amountAtomic: string | null;
};

/**
 * The challenge an x402 client reads in a 402, as @x402/core 2.6.0 reads it,
 * and what that means for the evaluated Arc offer:
 *
 * - It reads the PAYMENT-REQUIRED header when there is one, and otherwise the
 *   body. Its x402Version decides how it signs, compared with ===. x402 v1
 *   names networks, and no v1 name is Arc mainnet (@x402/evm's
 *   EVM_NETWORK_CHAIN_ID_MAP), so no x402 v1 client can sign the Arc accept,
 *   only another network's accept beside it. A challenge whose x402Version is
 *   not the number 2 therefore never passes (versionProblem).
 * - In an x402 v2 challenge, a client registered for every eip155 network
 *   (registerExactEvmScheme's default) signs the first accept whose network
 *   a JavaScript RegExp reads as "eip155:..." and whose scheme is "exact"
 *   (firstSelected). When that is not the evaluated offer, a pass says so in
 *   a note: only a client restricted to eip155:5042, or veyra-trust-guard,
 *   pays the evaluated offer then.
 *
 * Null when the channel the client reads is missing or cannot be read: the
 * offer census already blocks on a channel it cannot read.
 */
export function clientChallenge(channels: ChallengeChannels | null | undefined): {
  versionProblem: string | null;
  firstSelected: Record<string, unknown> | null;
} | null {
  if (!channels) return null;
  const fromHeader = channels.header !== null;
  const channel = channels.header ?? channels.body;
  if (!channel || channel.unreadable) return null;
  const where = fromHeader
    ? "The PAYMENT-REQUIRED header"
    : "The body, which an x402 client reads when there is no PAYMENT-REQUIRED header,";
  const version = channel.writtenVersion ?? null;
  const versionProblem = version === 2
    ? null
    : version === 1
      ? `${where} is an x402 v1 challenge (x402Version 1). x402 v1 has no network name for Arc mainnet, so an x402 v1 client cannot sign its Arc accept, only another network's accept, which was not evaluated.`
      : `${where} does not declare x402Version 2 as a number, so no x402 v2 client signs its Arc accept as evaluated.`;
  /* The stock selector filters every accept by network first, with a RegExp
     test that coerces the value: one that throws stops the client signing
     anything at all. */
  const texts = channel.accepts.map((raw) => clientReadText(raw.network));
  if (texts.some((text) => text === null)) return { versionProblem, firstSelected: null };
  const index = channel.accepts.findIndex((raw, at) => /^eip155:.*$/.test(texts[at] ?? "") && raw.scheme === "exact");
  return { versionProblem, firstSelected: index >= 0 ? channel.accepts[index] : null };
}

/** Whether an accept is the evaluated offer itself: same scheme, network, asset, payee and amount as a v2 client signs it. */
export function isEvaluatedOffer(raw: Record<string, unknown>, offer: EvaluatedOffer): boolean {
  const text = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
  const amount = readAcceptAmount(raw, 2);
  return raw.scheme === offer.scheme
    && (clientReadText(raw.network) ?? "").trim().toLowerCase() === offer.network
    && text(raw.asset) === offer.asset
    && text(raw.payTo) === offer.payTo
    && amount.readable && amount.decimal && amount.atomic === offer.amountAtomic;
}

/** An accept described by what it shows in the shape it claims: seller text of any other shape is not repeated. */
export function describeOtherAccept(raw: Record<string, unknown>): OtherAcceptFirst {
  const network = (clientReadText(raw.network) ?? "").trim().toLowerCase();
  const asset = typeof raw.asset === "string" ? raw.asset.trim().toLowerCase() : "";
  const payTo = typeof raw.payTo === "string" ? raw.payTo.trim().toLowerCase() : "";
  const amount = readAcceptAmount(raw, 2);
  return {
    network: /^eip155:\d{1,12}$/.test(network) ? network : null,
    asset: /^0x[0-9a-f]{40}$/.test(asset) ? asset : null,
    payTo: /^0x[0-9a-f]{40}$/.test(payTo) ? payTo : null,
    amountAtomic: amount.readable && amount.decimal && amount.atomic.length <= 40 ? amount.atomic : null,
  };
}

export async function readPublicArcChallenge(input: {
  /** The normalized resource: its catalogue method is looked up by it. */
  resource: string;
  /** The URL to request, as given (see probeTargetUrl). Defaults to `resource`. */
  target?: string;
  method?: unknown;
  lookupMethod?: (resource: string) => Promise<ProbeMethod | null>;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  now?: Date;
}): Promise<{
  method: ProbeMethod;
  accept: ObservedAccept;
  docsUrl: string | null;
  /** Every Arc mainnet accept in the 402 that was read, header and body alike (see arcOffersIn). */
  arcOffers: ArcOfferInput[];
  /** Both challenge channels of that 402, as read (see clientChallenge). */
  channels: ChallengeChannels | null;
}> {
  const target = input.target ?? input.resource;
  if (!input.resource.startsWith("https://") || !target.startsWith("https://")) {
    throw new TrustApiError("resource_scheme_unsupported", 400, "Use an HTTPS resource URL.");
  }
  const explicit = input.method !== undefined && input.method !== null;
  if (explicit && typeof input.method !== "string") {
    throw new TrustApiError("method_unsupported");
  }
  const preferred = explicit
    ? parseProbeMethod(input.method)
    : (await (input.lookupMethod ?? circleMethod)(input.resource)) ?? "POST";
  const methods: ProbeMethod[] = explicit
    ? [preferred]
    : [preferred, preferred === "POST" ? "GET" : "POST"];

  let reachable = false;
  let lastStatus: number | null = null;
  let saw402 = false;
  let sawAccepts = false;
  const offeredNetworks: string[] = [];
  /* Arc accepts that were there but could not be evaluated, so a refusal can say so. */
  const unscored: ArcOfferInput[] = [];
  for (const method of methods) {
    const challenge = await readX402Challenge(target, method, input.fetchImpl);
    reachable ||= challenge.httpStatus !== null;
    lastStatus = challenge.httpStatus ?? lastStatus;
    if (challenge.httpStatus !== 402) continue;
    saw402 = true;
    sawAccepts ||= challenge.accepts.length > 0;
    offeredNetworks.push(...challenge.accepts.map((accept) => accept.network));
    const accept = selectBaselineAccept(challenge.accepts.filter(isScorableArcOffer));
    if (accept) {
      return { method, accept, docsUrl: challenge.docsUrl, arcOffers: arcOffersIn(challenge.channels), channels: challenge.channels };
    }
    unscored.push(...arcOffersIn(challenge.channels, { unreadableChannels: false }));
  }
  const evaluatedAt = (input.now ?? new Date()).toISOString();
  const context = { resource: input.resource, probedUrl: target, method: preferred };
  if (!reachable) {
    throw new TrustApiError("endpoint_unreachable", 502, "The endpoint did not answer.", {
      ...context,
      preflight: buildRefusalPreflight({ stage: "unreachable", evaluatedAt }),
    });
  }
  if (sawAccepts) {
    throw new TrustApiError("arc_mainnet_not_offered", 422,
      "The endpoint offered no usable Arc mainnet USDC option in its live x402 challenge.", {
        ...context,
        preflight: buildRefusalPreflight({
          stage: "no_arc_offer", evaluatedAt, httpStatus: 402, networks: offeredNetworks, unscoredArcOffers: unscored,
        }),
      });
  }
  /* One public code for both cases, as before; the preflight says which. */
  throw new TrustApiError("no_payable_challenge", 422,
    "The endpoint published no readable HTTP 402 challenge for the method checked.", {
      ...context,
      preflight: saw402
        ? buildRefusalPreflight({ stage: "unparseable", evaluatedAt, httpStatus: 402 })
        : buildRefusalPreflight({ stage: "no_402", evaluatedAt, httpStatus: lastStatus }),
    });
}
