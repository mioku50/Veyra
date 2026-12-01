/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Defensive readers for the State of Arc x402 report and the 7-day index
 * summary. Both are read as `unknown`: the fields the safety track adds
 * (kind, computedAt, drift.payeeChangePairs, index7d, checkedEndpoints7d...)
 * may be absent on the deployed server, and a missing field must turn into
 * "not reported" or into a line that is not shown, never into a guess.
 *
 * Nothing here imports lib/: the readers take whatever the cached loaders
 * return and keep only the fields that are present and well formed.
 */

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const iso = (value: unknown): string | null => {
  const text = str(value);
  return text && !Number.isNaN(Date.parse(text)) ? text : null;
};

export type BarRow = { id: string; label: string; count: number; share: number | null; highlight?: boolean };

/** hosts and share may be null: the report leaves hosts null when hostnames
 *  were not read, and share null when there were no payee mismatches. */
export type PayeePair = { payees: [string, string]; events: number; endpoints: number | null; hosts: number | null; share: number | null };

export type StateView = {
  /** "live" (recomputed every 10 minutes) or "snapshot"; null when the payload does not say. */
  kind: "live" | "snapshot" | null;
  /** When the figures were computed: computedAt, falling back to snapshotAt. */
  computedAt: string | null;
  snapshotMonth: string | null;
  listingsDays: number | null;
  checksDays: number | null;
  listings: number | null;
  distinctHosts: number | null;
  checksInWindow: number | null;
  arcChallengeRate: number | null;
  arcChallengeCount: number | null;
  paytoChangedCount: number | null;
  paytoChangedRate: number | null;
  /** Top payee pairs behind the payee mismatches; null when not reported. */
  payeeChangePairs: PayeePair[] | null;
  priceBuckets: BarRow[];
  hosts: BarRow[];
  sources: BarRow[];
  multiSourceCount: number | null;
};

const PRICE_LABEL: Record<string, string> = {
  zero_or_dynamic: "0 / dynamic",
  under_0_01: "< 0.01 USDC",
  "0_01_to_under_0_10": "0.01 – < 0.10",
  exact_0_10: "exactly 0.10",
  over_0_10_to_1_00: "> 0.10 – 1.00",
  over_1_00: "> 1.00 USDC",
};

function readPairs(value: unknown): PayeePair[] | null {
  if (!Array.isArray(value)) return null;
  const pairs: PayeePair[] = [];
  for (const entry of value) {
    if (!isObject(entry) || !Array.isArray(entry.payees)) continue;
    const [a, b] = entry.payees;
    const events = num(entry.events);
    if (!str(a) || !str(b) || events === null) continue;
    pairs.push({ payees: [a as string, b as string], events, endpoints: num(entry.endpoints), hosts: num(entry.hosts), share: num(entry.share) });
  }
  return pairs;
}

export function readStateView(report: unknown): StateView | null {
  if (!isObject(report)) return null;
  const windows = isObject(report.windows) ? report.windows : {};
  const overview = isObject(report.overview) ? report.overview : {};
  const liveness = isObject(report.liveness) ? report.liveness : {};
  const drift = isObject(report.drift) ? report.drift : {};
  const pricing = isObject(report.pricing) ? report.pricing : {};
  const concentration = isObject(report.concentration) ? report.concentration : {};
  const sources = isObject(report.sources) ? report.sources : {};
  const listings = num(overview.listings);
  const distinctHosts = num(overview.distinctHosts);

  const priceBuckets: BarRow[] = Array.isArray(pricing.buckets)
    ? pricing.buckets.flatMap((bucket): BarRow[] => {
        if (!isObject(bucket)) return [];
        const id = str(bucket.id);
        const count = num(bucket.count);
        if (!id || count === null) return [];
        return [{ id, label: PRICE_LABEL[id] ?? str(bucket.label) ?? id, count, share: num(bucket.share), highlight: id === "exact_0_10" }];
      })
    : [];

  const top = Array.isArray(concentration.top5Hosts)
    ? concentration.top5Hosts.flatMap((host, index): BarRow[] => {
        if (!isObject(host)) return [];
        const hostname = str(host.hostname);
        const count = num(host.listings);
        if (!hostname || count === null) return [];
        return [{ id: hostname, label: hostname, count, share: num(host.share), highlight: index === 0 }];
      })
    : [];
  const hosts = [...top];
  if (top.length > 0 && listings !== null && distinctHosts !== null && distinctHosts > top.length) {
    const rest = listings - top.reduce((sum, row) => sum + row.count, 0);
    if (rest > 0) {
      hosts.push({
        id: "other",
        label: `${distinctHosts - top.length} other hosts`,
        count: rest,
        share: listings > 0 ? rest / listings : null,
      });
    }
  }

  const sourceRows: BarRow[] = (
    [
      ["circle", "Circle catalogue"],
      ["bazaar", "x402 Bazaar"],
      ["erc8004", "ERC-8004 registry on Arc"],
    ] as const
  ).flatMap(([key, label]): BarRow[] => {
    const entry = sources[key];
    if (!isObject(entry)) return [];
    const count = num(entry.count);
    return count === null ? [] : [{ id: key, label, count, share: num(entry.share) }];
  });

  const kind = report.kind === "live" || report.kind === "snapshot" ? report.kind : null;

  return {
    kind,
    computedAt: iso(report.computedAt) ?? iso(report.snapshotAt),
    snapshotMonth: str(report.snapshotMonth),
    listingsDays: num(windows.listingsDays),
    checksDays: num(windows.checksDays),
    listings,
    distinctHosts,
    checksInWindow: num(overview.checksInWindow),
    arcChallengeRate: num(liveness.arcChallengeRate),
    arcChallengeCount: num(liveness.arcChallengeCount),
    paytoChangedCount: num(drift.paytoChangedCount),
    paytoChangedRate: num(drift.paytoChangedRate),
    payeeChangePairs: readPairs(drift.payeeChangePairs),
    priceBuckets,
    hosts,
    sources: sourceRows,
    multiSourceCount: num(sources.multiSourceCount),
  };
}

const integer = new Intl.NumberFormat("en-US");
export const formatInt = (value: number) => integer.format(value);
export const formatShare = (share: number) => `${(share * 100).toFixed(1)}%`;

/** A pair must explain at least this share of the payee mismatches before the
 *  home page names it. Below it the line is not shown. */
export const DOMINANT_PAIR_SHARE = 0.5;

export type PayeeDataLine = { text: string; windowDays: number; computedAt: string | null };

/**
 * The Publication data finding, qualified: how many unpaid checks saw a payee
 * different from the catalogue, and how much of that one pair of wallets
 * explains. It exists only when the report carries the pair breakdown and one
 * pair dominates; otherwise it returns null and the page shows nothing,
 * because an unqualified mismatch rate overstates the risk.
 *
 * It states only what the report computes. A pair is one catalogue payee and
 * one live payee seen on the same checks; that alone does not show who runs
 * the wallets or whether the payee moves back and forth, so the line never
 * says so.
 */
export function payeeDataLine(view: StateView | null): PayeeDataLine | null {
  if (!view || !view.payeeChangePairs || view.payeeChangePairs.length === 0) return null;
  const { paytoChangedCount, checksInWindow, checksDays } = view;
  if (paytoChangedCount === null || checksInWindow === null || checksDays === null) return null;
  if (paytoChangedCount <= 0 || checksInWindow <= 0) return null;
  const top = [...view.payeeChangePairs].sort((a, b) => b.events - a.events)[0];
  if (top.events > paytoChangedCount) return null;
  const share = top.share ?? top.events / paytoChangedCount;
  if (share < DOMINANT_PAIR_SHARE) return null;
  const rate = formatShare(paytoChangedCount / checksInWindow);
  const hosts = top.hosts === null ? null : top.hosts === 1 ? "1 host" : `${formatInt(top.hosts)} hosts`;
  return {
    text:
      `In the last ${checksDays} days, ${formatInt(paytoChangedCount)} of ${formatInt(checksInWindow)} unpaid checks (${rate}) ` +
      `saw a payee different from the catalogue; ${formatInt(top.events)} of them (${formatShare(share)}) involve the same ` +
      `two wallets (catalogue payee vs live payee)${hosts ? ` across ${hosts}` : ""}.`,
    windowDays: checksDays,
    computedAt: view.computedAt,
  };
}

export type IndexView = {
  listings: number | null;
  hosts: number | null;
  checks7d: number | null;
  arcChallengeChecks7d: number | null;
  arcChallengeRate7d: number | null;
  asOf: string | null;
  /** Sample coverage; null when the summary does not report it. */
  checkedEndpoints7d: number | null;
  checkedHosts7d: number | null;
  /** True when a window read stopped at the row cap: every count is then a
   *  lower bound. Null when the summary does not say. */
  truncated: boolean | null;
};

export function readIndexView(summary: unknown): IndexView | null {
  if (!isObject(summary)) return null;
  return {
    listings: num(summary.listings),
    hosts: num(summary.hosts),
    checks7d: num(summary.checks7d),
    arcChallengeChecks7d: num(summary.arcChallengeChecks7d),
    arcChallengeRate7d: num(summary.arcChallengeRate7d),
    asOf: iso(summary.asOf),
    checkedEndpoints7d: num(summary.checkedEndpoints7d),
    checkedHosts7d: num(summary.checkedHosts7d),
    truncated: typeof summary.truncated === "boolean" ? summary.truncated : null,
  };
}

/** A count, said as a lower bound ("at least 25,000") when the read that
 *  produced it stopped at the row cap. */
export function countText(value: number, lowerBound: boolean): string {
  return lowerBound ? `at least ${formatInt(value)}` : formatInt(value);
}

/**
 * "1,368 checks covering 1,003 of 4,955 listings (20.2%)", or "coverage not
 * reported". When the read stopped at the row cap every count is a lower
 * bound and the share of two lower bounds means nothing, so none is given.
 */
export function coverageLine(index: IndexView): string {
  const { checks7d, checkedEndpoints7d, listings } = index;
  if (checks7d === null || checkedEndpoints7d === null || listings === null || listings <= 0) {
    return "coverage not reported";
  }
  if (index.truncated === true) {
    return `${countText(checks7d, true)} checks covering ${countText(checkedEndpoints7d, true)} of `
      + `${countText(listings, true)} listings (the read stopped at the row cap, so no share is given)`;
  }
  return `${formatInt(checks7d)} checks covering ${formatInt(checkedEndpoints7d)} of ${formatInt(listings)} listings (${formatShare(checkedEndpoints7d / listings)})`;
}

/** The fields of an index listing's latest check that its "Last result" cell reads. */
export type LatestCheckFacts = {
  drift: readonly string[];
  arcChallenge: boolean;
  httpStatus: number | null;
  errorCategory: string | null;
};

/**
 * The "Last result" cell of the index: what the listing's latest unpaid check
 * saw. "—" only when there is no check; when the checks could not be read the
 * cell says so, because an empty cell would read as "never checked".
 */
export function latestCheckLabel(check: LatestCheckFacts | null, checksRead: boolean): string {
  if (!checksRead) return "not read";
  if (!check) return "—";
  if (check.drift.length > 0) return `differs: ${check.drift.map((code) => code.replaceAll("_", " ")).join(", ")}`;
  if (check.arcChallenge) return "Arc USDC 402 seen";
  if (check.httpStatus === 402) return "402, no Arc USDC";
  if (check.httpStatus !== null) return `HTTP ${check.httpStatus}`;
  return check.errorCategory === "timeout" ? "timed out" : "unreachable";
}

/**
 * The index list's "List truncated" note, or null. Two things can cut it
 * short: the 7-day read behind the totals stops at its row cap (the totals
 * are then lower bounds), and the page links stop at the last page number.
 */
export function listTruncatedNote(input: { readCapped: boolean; pagesEnd: boolean; rowCap: number; lastPage: number }): string | null {
  if (!input.readCapped && !input.pagesEnd) return null;
  const parts: string[] = [];
  if (input.readCapped) {
    parts.push(`The 7-day index holds more listings than one read takes (${formatInt(input.rowCap)} rows), so the totals above are lower bounds.`);
  }
  if (input.pagesEnd) parts.push(`Page links stop at page ${input.lastPage}.`);
  parts.push("Search by host or path, or pick a method, to narrow the list.");
  return parts.join(" ");
}

/** "since the prior snapshot" counts, with how far back the checks behind them reach. */
export type SincePriorView = {
  priorSnapshotMonth: string | null;
  payeeChangeEvents: number | null;
  priceChangeEvents: number | null;
  /** True: the counts cover the whole period. False: older checks were
   *  deleted, so the counts are lower bounds from coverageFrom. Null: not said. */
  complete: boolean | null;
  coverageFrom: string | null;
};

/** changes.sincePriorSnapshot, read field by field; null when there is none. */
export function readSincePrior(report: unknown): SincePriorView | null {
  if (!isObject(report) || !isObject(report.changes) || !isObject(report.changes.sincePriorSnapshot)) return null;
  const since = report.changes.sincePriorSnapshot;
  return {
    priorSnapshotMonth: str(since.priorSnapshotMonth),
    payeeChangeEvents: num(since.payeeChangeEventsSincePrior),
    priceChangeEvents: num(since.priceChangeEventsSincePrior),
    complete: typeof since.complete === "boolean" ? since.complete : null,
    coverageFrom: iso(since.coverageFrom),
  };
}

/** True only when the report says older checks were deleted: the counts are then lower bounds. */
export function sincePriorIsLowerBound(view: SincePriorView | null): boolean {
  return view?.complete === false;
}
