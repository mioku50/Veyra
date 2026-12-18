/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { BRAND } from "../lib/brand.ts";
import { setByoaClientForTesting } from "../lib/byoa/service.ts";
import {
  ARC_STATE_MONTH_PATTERN,
  ARC_STATE_SQL_PATH,
  computeArcStateReport,
  index7dFromSummary,
  labelStoredSnapshot,
  parseArcStateSnapshotArgs,
  saveMonthlyArcStateSnapshot,
  type ArcStateCheckRow,
  type ArcStateListingRow,
  type ArcStatePriorSnapshot,
} from "../lib/discovery/arc-state.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const listings: ArcStateListingRow[] = [
  { hostname: "b.example", method: "GET", sources: ["circle"], listed_amount: "0" },
  { hostname: "b.example", method: "GET", sources: ["circle", "bazaar"], listed_amount: "5000" },
  { hostname: "a.example", method: "POST", sources: ["bazaar"], listed_amount: "10000" },
  { hostname: "a.example", method: "GET", sources: ["circle"], listed_amount: "100000" },
  { hostname: "c.example", method: "POST", sources: ["erc8004"], listed_amount: "100000" },
  { hostname: "d.example", method: "GET", sources: ["circle"], listed_amount: "500000" },
  { hostname: "e.example", method: "POST", sources: ["bazaar"], listed_amount: "1000000" },
  { hostname: "f.example", method: "GET", sources: ["erc8004"], listed_amount: "2500000" },
];

const payeeOne = "0x" + "1".repeat(40);
const payeeTwo = "0x" + "2".repeat(40);
const keyOne = "a".repeat(64);
const keyTwo = "b".repeat(64);
const keyThree = "c".repeat(64);

const checks: ArcStateCheckRow[] = [
  {
    resource_key: keyOne,
    checked_at: "2026-11-01T10:00:00.000Z",
    http_status: 402,
    arc_challenge: true,
    live_amount: "100000",
    live_payee: payeeOne,
    drift: [],
    latency_ms: 100,
  },
  // Intermediate timeout has null fields; the next non-null payee must still compare against payeeOne.
  {
    resource_key: keyOne,
    checked_at: "2026-11-10T10:00:00.000Z",
    http_status: null,
    arc_challenge: false,
    live_amount: null,
    live_payee: null,
    drift: [],
    latency_ms: null,
  },
  {
    resource_key: keyOne,
    checked_at: "2026-11-20T10:00:00.000Z",
    http_status: 402,
    arc_challenge: true,
    live_amount: "200000",
    live_payee: payeeTwo,
    drift: ["payto_changed", "price_changed"],
    latency_ms: 151,
  },
  {
    resource_key: keyTwo,
    checked_at: "2026-11-18T10:00:00.000Z",
    http_status: 402,
    arc_challenge: false,
    live_amount: null,
    live_payee: null,
    drift: ["rail_changed"],
    latency_ms: 200,
  },
  {
    resource_key: keyThree,
    checked_at: "2026-11-21T10:00:00.000Z",
    http_status: 200,
    arc_challenge: false,
    live_amount: null,
    live_payee: null,
    drift: [],
    latency_ms: 50,
  },
];

const priorSnapshot: ArcStatePriorSnapshot = {
  snapshot_month: "2026-10-01",
  snapshot_at: "2026-11-15T00:00:00.000Z",
  payload: {
    overview: { listings: 6, distinctHosts: 5, checksInWindow: 3 },
    liveness: { arcChallengeRate: 0.3333 },
    drift: { anyRate: 0.3333 },
  },
};

test("computeArcStateReport is deterministic and matches exact counts, shares, buckets, changes, and latency", () => {
  const snapshotAt = new Date("2026-11-24T12:00:00.000Z");
  const first = computeArcStateReport({
    snapshotAt,
    listings,
    checks,
    priorSnapshot,
  });
  const second = computeArcStateReport({
    snapshotAt,
    listings: [...listings].reverse(),
    checks: [...checks].reverse(),
    priorSnapshot,
  });

  assert.deepEqual(first, second);
  assert.equal(first.snapshotMonth, "2026-11-01");
  assert.equal(first.snapshotAt, "2026-11-24T12:00:00.000Z");
  assert.deepEqual(first.overview, {
    listings: 8,
    distinctHosts: 6,
    checksInWindow: 5,
    distinctCheckedEndpoints: 3,
  });
  assert.deepEqual(first.liveness, {
    reachableCount: 4,
    reachableRate: 0.8,
    http402Count: 3,
    http402Rate: 0.6,
    arcChallengeCount: 2,
    arcChallengeRate: 0.4,
  });
  assert.deepEqual(first.drift, {
    anyCount: 2,
    anyRate: 0.4,
    paytoChangedCount: 1,
    paytoChangedRate: 0.2,
    paytoChangedEndpoints: 1,
    payeeChangePairs: [],
    priceChangedCount: 1,
    priceChangedRate: 0.2,
    railChangedCount: 1,
    railChangedRate: 0.2,
  });
  assert.deepEqual(first.changes.withinWindow, {
    endpointsWithMultipleChecks: 1,
    payeeChangeEvents: 1,
    endpointsWithPayeeChange: 1,
    priceChangeEvents: 1,
    endpointsWithPriceChange: 1,
  });
  assert.deepEqual(first.changes.sincePriorSnapshot, {
    priorSnapshotMonth: "2026-10-01",
    priorSnapshotAt: "2026-11-15T00:00:00.000Z",
    listingsDelta: 2,
    distinctHostsDelta: 1,
    checksInWindowDelta: 2,
    arcChallengeRateDelta: 0.0667,
    driftAnyRateDelta: 0.0667,
    payeeChangeEventsSincePrior: 1,
    priceChangeEventsSincePrior: 1,
    paytoDriftChecksSincePrior: 1,
    priceDriftChecksSincePrior: 1,
    // Checks are kept from the window start (Oct 25), before Nov 12: one recheck interval before the prior snapshot.
    coverageFrom: "2026-11-12T00:00:00.000Z",
    complete: true,
  });

  // Deterministic tie-breaking: a.example and b.example both have 2 listings; a.example ranks first.
  assert.equal(first.concentration.top1Host, "a.example");
  assert.equal(first.concentration.top1Share, 0.25);
  assert.equal(first.concentration.top5Share, 0.875);
  assert.deepEqual(
    first.concentration.top5Hosts.map((host) => host.hostname),
    ["a.example", "b.example", "c.example", "d.example", "e.example"],
  );

  assert.deepEqual(first.methods, {
    GET: { count: 5, share: 0.625 },
    POST: { count: 3, share: 0.375 },
  });
  assert.equal(first.pricing.exactTenCentsCount, 2);
  assert.equal(first.pricing.exactTenCentsShare, 0.25);
  const bucketTotal = first.pricing.buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  assert.equal(bucketTotal, first.overview.listings);

  assert.deepEqual(first.sources, {
    circle: { count: 4, share: 0.5 },
    bazaar: { count: 3, share: 0.375 },
    erc8004: { count: 2, share: 0.25 },
    multiSourceCount: 1,
  });

  // Sorted non-null check latencies: [50, 100, 151, 200] -> median = 125.5 ms
  assert.deepEqual(first.latency, {
    medianMs: 125.5,
    sampleSize: 4,
    source: "arc_offer_checks",
  });
});

test("computeArcStateReport falls back cleanly when check latencies or prior snapshot are absent", () => {
  const withoutCheckLatency = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"),
    listings,
    checks: checks.map((check) => ({ ...check, latency_ms: null })),
    fallbackLatenciesMs: [40, 84, 85, 210],
    priorSnapshot: null,
  });
  assert.equal(withoutCheckLatency.changes.sincePriorSnapshot, null);
  assert.deepEqual(withoutCheckLatency.latency, {
    medianMs: 84.5,
    sampleSize: 4,
    source: "x402_endpoint_observations",
  });

  const empty = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"),
    listings: [],
    checks: [],
  });
  assert.equal(empty.concentration.top1Host, null);
  assert.equal(empty.liveness.arcChallengeRate, null);
  assert.deepEqual(empty.latency, {
    medianMs: null,
    sampleSize: 0,
    source: "none",
  });
});

test("methodology wording uses Observed attribution and omits verification claims", () => {
  const report = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"),
    listings,
    checks,
  });
  assert.equal(report.methodology.attribution, `Observed by ${BRAND.name}`);
  const serialized = JSON.stringify(report);
  assert(!/\bverif(?:ied|y|ying|ication)\b/i.test(serialized));
  assert(report.methodology.checkDefinition.includes("no payment header"));
  assert(report.methodology.checkDefinition.includes("no USDC spent"));
  assert(report.methodology.checkDefinition.includes("delivers results after payment"));

  const sql = readFileSync(resolve(REPO_ROOT, ARC_STATE_SQL_PATH), "utf8");
  for (const marker of [
    "arc_offer_index",
    "arc_offer_checks",
    "arc_state_snapshots",
    "x402_endpoint_observations",
    "percentile_cont(0.5)",
  ]) {
    assert(sql.includes(marker), `${ARC_STATE_SQL_PATH} must reference ${marker}`);
  }
});

test("payee drift is broken down by payee pair, so one operator is not read as the market", () => {
  const walletA = "0xa4751f" + "0".repeat(34);
  const walletB = "0xb8491f" + "0".repeat(34);
  const other = (n: number) => "0x" + n.toString(16).padStart(40, "e");
  const driftChecks: ArcStateCheckRow[] = [];
  const hostnameByKey = new Map<string, string>();
  // One operator rotating two wallets: 97 checks across 20 endpoints on 9 hosts,
  // half listed with A and answering B, half the other way round.
  for (let i = 0; i < 97; i += 1) {
    const key = (i % 20).toString(16).padStart(64, "0");
    hostnameByKey.set(key, `w${i % 20 % 9}.workers.example`);
    driftChecks.push({
      resource_key: key, checked_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
      http_status: 402, arc_challenge: true, live_amount: "100000",
      live_payee: i % 2 ? walletA : walletB.toUpperCase().replace("0X", "0x"), listed_payee: i % 2 ? walletB : walletA,
      drift: ["payto_changed"], latency_ms: 10,
    });
  }
  // Three unrelated sellers, one change each.
  for (let i = 0; i < 3; i += 1) {
    const key = (100 + i).toString(16).padStart(64, "0");
    hostnameByKey.set(key, `seller${i}.example`);
    driftChecks.push({
      resource_key: key, checked_at: "2026-11-02T00:00:00.000Z", http_status: 402, arc_challenge: true,
      live_amount: "100000", live_payee: other(i), listed_payee: other(i + 10), drift: ["payto_changed"], latency_ms: 10,
    });
  }
  // A clean check and a payto_changed check with no live payee (no pair).
  driftChecks.push({ resource_key: "f".repeat(64), checked_at: "2026-11-03T00:00:00.000Z", http_status: 402, arc_challenge: true,
    live_amount: "100000", live_payee: walletA, listed_payee: walletA, drift: [], latency_ms: 10 });
  driftChecks.push({ resource_key: "e".repeat(64), checked_at: "2026-11-03T00:00:00.000Z", http_status: 200, arc_challenge: false,
    live_amount: null, live_payee: null, listed_payee: walletA, drift: ["payto_changed"], latency_ms: 10 });

  const report = computeArcStateReport({ snapshotAt: new Date("2026-11-30T12:00:00.000Z"), listings, checks: driftChecks, hostnameByKey });
  assert.equal(report.drift.paytoChangedCount, 101);
  assert.equal(report.drift.paytoChangedEndpoints, 24);
  assert.equal(report.drift.payeeChangePairs.length, 4);
  const [top, ...rest] = report.drift.payeeChangePairs;
  assert.deepEqual(top.payees, [walletA, walletB], "lowercase, unordered");
  assert.equal(top.events, 97);
  assert.equal(top.endpoints, 20);
  assert.equal(top.hosts, 9, "one pair spans nine hosts: a host is not an operator");
  assert.equal(top.share, 0.9604);
  assert.ok(rest.every((pair) => pair.events === 1 && pair.hosts === 1));
  assert.ok(report.methodology.limitations.some((line) => line.startsWith("A host is not an operator")));

  const withoutHosts = computeArcStateReport({ snapshotAt: new Date("2026-11-30T12:00:00.000Z"), listings, checks: driftChecks });
  assert.equal(withoutHosts.drift.payeeChangePairs[0].hosts, null, "hosts not read are not reported as zero");

  const many = computeArcStateReport({
    snapshotAt: new Date("2026-11-30T12:00:00.000Z"), listings,
    checks: Array.from({ length: 8 }, (_, i) => ({ ...driftChecks[97], live_payee: other(i), listed_payee: other(i + 20) })),
  });
  assert.equal(many.drift.payeeChangePairs.length, 5, "top five only");
});

test("live and stored figures are labelled apart", () => {
  const live = computeArcStateReport({ snapshotAt: new Date("2026-11-30T12:00:00.000Z"), listings, checks });
  assert.equal(live.kind, "live");
  assert.equal(live.computedAt, "2026-11-30T12:00:00.000Z");
  assert.equal(live.schemaVersion, 1);
  assert.ok(live.methodology.limitations.some((line) => /Only aggregates are stored/.test(line) && /cannot be recomputed/.test(line)));

  // A snapshot written before the label existed is still served as a snapshot.
  const { kind: _kind, computedAt: _computedAt, ...legacyPayload } = live;
  const stored = labelStoredSnapshot({ snapshot_month: "2026-11-01", snapshot_at: "2026-11-24T20:35:19Z", payload: legacyPayload });
  assert.equal(stored.kind, "snapshot");
  assert.equal(stored.computedAt, live.snapshotAt);
  assert.equal(labelStoredSnapshot({ snapshot_month: "2026-11-01", snapshot_at: "2026-11-24T20:35:19Z", payload: { ...live } }).kind, "snapshot");

  assert.ok(ARC_STATE_MONTH_PATTERN.test("2026-11"));
  for (const bad of ["2026-13", "2026-1", "2026-11-01", "../x", ""]) assert.ok(!ARC_STATE_MONTH_PATTERN.test(bad), bad);

  const writer = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-state.ts"), "utf8");
  assert.match(writer, /payload: \{ \.\.\.report, kind: "snapshot" \}/, "a stored month is written as a snapshot");
});

test("/state and /state.json build the payload through one function and one report cache key", () => {
  const cache = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-state-cache.ts"), "utf8");
  assert.match(cache, /export async function getCachedArcStateReport\(\)[^{]*\{\s*return getCachedArcStatePayload\(\);\s*\}/);
  assert.equal((cache.match(/unstable_cache\(/g) ?? []).length, 1, "one cache function and key for the report");
  assert.doesNotMatch(cache, /can never show two different readings/, "the comment claims only what one cache key gives");
  /* The pages and the route handler keep separate copies of that entry. */
  assert.doesNotMatch(cache, /they read the same entry/);
  const payloadDoc = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-state.ts"), "utf8");
  assert.doesNotMatch(payloadDoc, /one object, from one cache entry/);
  const route = readFileSync(resolve(REPO_ROOT, "app/state.json/route.ts"), "utf8");
  assert.doesNotMatch(route, /same cached\s+(\*\s+)?object/);
  assert.match(route, /getCachedArcStatePayload\(\)/);
  assert.match(route, /readArcStateSnapshot\(month\)/);

  /* A failed 7-day read is never cached as index7d:null: the 7-day figures
     come from the home page's summary entry, whose loader throws on a failed
     read so the last good summary stays in the cache. */
  assert.doesNotMatch(cache, /readArcOfferIndexSummary\([^)]*\)\.catch\(\(\) => null\)/);
  assert.match(cache, /getCachedArcOfferIndexSummary\(\)/);
  assert.match(cache, /index7d: index7dFromSummary\(summary\)/);
  const summaryCache = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-offer-summary-cache.ts"), "utf8");
  assert.match(summaryCache, /if \(!summary\) throw new Error\("arc_offer_index_summary_unavailable"\)/);

  assert.equal(index7dFromSummary(null), null);
  const summary = {
    listings: 4955, hosts: 116, checks7d: 600, arcChallengeChecks7d: 593, arcChallengeRate7d: 593 / 600,
    asOf: "2026-11-30T12:00:00.000Z", checkedEndpoints7d: 580, checkedHosts7d: 40, truncated: false,
  };
  assert.deepEqual(index7dFromSummary(summary), {
    windowDays: 7, asOf: "2026-11-30T12:00:00.000Z", listings: 4955, hosts: 116, checks: 600,
    arcChallengeChecks: 593, arcChallengeRate: 593 / 600, checkedEndpoints: 580, checkedHosts: 40,
    truncated: false,
  });
  assert.equal(index7dFromSummary({ ...summary, truncated: true })?.truncated, true, "a capped read is labelled, not silent");

  const sql = readFileSync(resolve(REPO_ROOT, ARC_STATE_SQL_PATH), "utf8");
  assert.doesNotMatch(sql, /Exact historical reproduction/, "the SQL no longer claims to reproduce stored snapshots");
  assert.match(sql, /cannot reproduce a stored monthly snapshot/);
});

test("a stored month is never overwritten, and a backdated run cannot write one", async () => {
  assert.deepEqual(parseArcStateSnapshotArgs([]), { dryRun: false, at: null });
  assert.deepEqual(parseArcStateSnapshotArgs(["--dry-run"]), { dryRun: true, at: null });
  assert.equal(parseArcStateSnapshotArgs(["--at=2026-11-24T20:35:19Z", "--dry-run"]).at?.toISOString(), "2026-11-24T20:35:19.000Z");
  assert.throws(() => parseArcStateSnapshotArgs(["--at=2026-11-24T20:35:19Z"]), /only with --dry-run/);
  assert.throws(() => parseArcStateSnapshotArgs(["--dry-run", "--at=yesterday"]), /Invalid --at timestamp/);
  assert.throws(() => parseArcStateSnapshotArgs(["--at", "2026-11-24T20:35:19Z"]), /--at=<ISO timestamp>/);

  type Write = { table: string; row: Record<string, unknown>; options: unknown; columns: unknown };
  const writes: Write[] = [];
  const store = (answer: { data: unknown; error: unknown }) => ({
    from: (table: string) => ({
      upsert: (row: Record<string, unknown>, options: unknown) => ({
        select: (columns: unknown) => ({
          abortSignal: async () => {
            writes.push({ table, row, options, columns });
            return answer;
          },
        }),
      }),
    }),
  }) as never;
  const report = computeArcStateReport({ snapshotAt: new Date("2026-12-01T00:11:00.000Z"), listings, checks });

  setByoaClientForTesting(store({ data: [{ snapshot_month: "2026-12-01" }], error: null }));
  try {
    const saved = await saveMonthlyArcStateSnapshot(report);
    assert.equal(saved.inserted, true);
    assert.equal(saved.snapshotMonth, "2026-12-01");
  } finally {
    setByoaClientForTesting(null);
  }
  assert.equal(writes[0].table, "arc_state_snapshots");
  assert.deepEqual(writes[0].options, { onConflict: "snapshot_month", ignoreDuplicates: true }, "insert-only: a conflict is ignored, never updated");
  assert.equal(writes[0].columns, "snapshot_month", "the inserted row is read back to tell an insert from a kept month");
  assert.equal((writes[0].row.payload as { kind?: string }).kind, "snapshot");

  // The month already has a row: it is kept and the caller is told.
  setByoaClientForTesting(store({ data: [], error: null }));
  try {
    assert.equal((await saveMonthlyArcStateSnapshot(report)).inserted, false);
  } finally {
    setByoaClientForTesting(null);
  }
  setByoaClientForTesting(store({ data: null, error: { code: "42501" } }));
  try {
    await assert.rejects(saveMonthlyArcStateSnapshot(report), /arc_state_snapshot_write_failed:42501/);
  } finally {
    setByoaClientForTesting(null);
  }

  // The script reads its arguments before it reads or writes anything...
  const script = readFileSync(resolve(REPO_ROOT, "scripts/snapshot-arc-state.mts"), "utf8");
  assert.ok(script.indexOf("parseArcStateSnapshotArgs(") >= 0);
  assert.ok(script.indexOf("parseArcStateSnapshotArgs(") < script.indexOf("readLiveArcStateReport("));
  assert.ok(script.indexOf("parseArcStateSnapshotArgs(") < script.indexOf("saveMonthlyArcStateSnapshot("));
  // ...and refuses a backdated write. Run with no database settings at all.
  const run = spawnSync(process.execPath, [
    "--experimental-transform-types", "--no-warnings", "scripts/snapshot-arc-state.mts", "--at=2026-11-24T20:35:19Z",
  ], { cwd: REPO_ROOT, env: { PATH: process.env.PATH ?? "" }, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /only with --dry-run/);
  assert.equal(run.stdout, "");
});

test("median latency counts only checks that got an HTTP answer", () => {
  const at = (day: number) => `2026-11-${String(day).padStart(2, "0")}T10:00:00.000Z`;
  const failed = (day: number, latency: number): ArcStateCheckRow => ({
    resource_key: keyOne, checked_at: at(day), http_status: null, arc_challenge: false,
    live_amount: null, live_payee: null, drift: [], latency_ms: latency,
  });
  // A window of timeouts only: the time to failure is not a response time.
  const onlyFailures = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"), listings,
    checks: [failed(1, 4_800), failed(2, 5_000), failed(3, 4_900)],
  });
  assert.deepEqual(onlyFailures.latency, { medianMs: null, sampleSize: 0, source: "none" });

  const mixed = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"), listings,
    checks: [failed(1, 4_800), failed(2, 5_000), { ...failed(3, 120), http_status: 402 }, { ...failed(4, 80), http_status: 200 }],
  });
  assert.deepEqual(mixed.latency, { medianMs: 100, sampleSize: 2, source: "arc_offer_checks" });

  // With no answered check in the window, the fallback (already filtered by the query) is used.
  const fallback = computeArcStateReport({
    snapshotAt: new Date("2026-11-24T12:00:00.000Z"), listings,
    checks: [failed(1, 4_800)], fallbackLatenciesMs: [300, 500],
  });
  assert.deepEqual(fallback.latency, { medianMs: 400, sampleSize: 2, source: "x402_endpoint_observations" });
  assert.ok(fallback.methodology.limitations.some((line) => /only checks that received an HTTP response/.test(line)));

  const reader = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-state.ts"), "utf8");
  assert.match(reader, /\.not\("latency_ms", "is", null\)\s*\.not\("http_status", "is", null\)/, "the fallback read skips failed fetches");
  const sql = readFileSync(resolve(REPO_ROOT, ARC_STATE_SQL_PATH), "utf8");
  assert.match(sql, /WHERE latency_ms IS NOT NULL AND latency_ms >= 0 AND http_status IS NOT NULL/, "the SQL check latency skips failed fetches");
  assert.match(sql, /AND o\.http_status IS NOT NULL/, "the SQL fallback latency skips failed fetches");
});

test("changes since the prior snapshot compare with a baseline check before it, and say when they cannot", () => {
  const key = "d".repeat(64);
  const payeeA = "0x" + "a".repeat(40);
  const payeeB = "0x" + "b".repeat(40);
  const check = (checkedAt: string, payee: string, drift: string[] = []): ArcStateCheckRow => ({
    resource_key: key, checked_at: checkedAt, http_status: 402, arc_challenge: true,
    live_amount: "100000", live_payee: payee, listed_payee: payeeA, drift, latency_ms: 90,
  });
  /* Checked on Nov 23 (A), the prior snapshot on Nov 24, a change on Nov 26
     (B), the report on Dec 24. The window starts on Nov 24, so the Nov 23
     check is outside it: only a baseline check can show the change. */
  const prior: ArcStatePriorSnapshot = { ...priorSnapshot, snapshot_month: "2026-11-01", snapshot_at: "2026-11-24T00:00:00.000Z" };
  const snapshotAt = new Date("2026-12-24T00:00:00.000Z");
  const window = [check("2026-11-26T00:00:00.000Z", payeeB, ["payto_changed"]), check("2026-11-29T00:00:00.000Z", payeeB, ["payto_changed"])];
  const baseline = [check("2026-11-23T00:00:00.000Z", payeeA)];

  // Checks kept since Nov 1: the baseline is there, the change is counted, and the counts are complete.
  const kept = computeArcStateReport({
    snapshotAt, listings, checks: window, priorSnapshot: prior, baselineChecks: baseline, checksRetainedFrom: "2026-11-01T00:00:00.000Z",
  });
  assert.equal(kept.changes.sincePriorSnapshot?.payeeChangeEventsSincePrior, 1, "the Nov 26 change against the Nov 23 check");
  assert.equal(kept.changes.sincePriorSnapshot?.paytoDriftChecksSincePrior, 2);
  assert.equal(kept.changes.sincePriorSnapshot?.complete, true);
  assert.equal(kept.changes.sincePriorSnapshot?.coverageFrom, "2026-11-21T00:00:00.000Z", "72 hours before the prior snapshot");
  // The baseline check is not a window figure.
  assert.equal(kept.overview.checksInWindow, 2);
  assert.equal(kept.changes.withinWindow.payeeChangeEvents, 0);

  // Checks kept 30 days, as pruning keeps them: the baseline was deleted, so the counts are a lower bound and say so.
  const pruned = computeArcStateReport({ snapshotAt, listings, checks: window, priorSnapshot: prior });
  assert.equal(pruned.changes.sincePriorSnapshot?.complete, false);
  assert.equal(pruned.changes.sincePriorSnapshot?.coverageFrom, "2026-11-24T00:00:00.000Z", "from the oldest check still kept");
  assert.equal(pruned.changes.sincePriorSnapshot?.payeeChangeEventsSincePrior, 0, "the change has nothing to compare with");

  // A baseline row older than the coverage start is not used, and an unknown retention is never complete.
  const unknown = computeArcStateReport({
    snapshotAt, listings, checks: window, priorSnapshot: prior, baselineChecks: baseline, checksRetainedFrom: null,
  });
  assert.equal(unknown.changes.sincePriorSnapshot?.complete, false);
  assert.equal(unknown.changes.sincePriorSnapshot?.payeeChangeEventsSincePrior, 0);

  // A recent prior snapshot is covered by the window alone.
  const recent = computeArcStateReport({
    snapshotAt: new Date("2026-12-05T00:00:00.000Z"), listings, priorSnapshot: prior,
    checks: [...baseline, ...window],
  });
  assert.equal(recent.changes.sincePriorSnapshot?.complete, true);
  assert.equal(recent.changes.sincePriorSnapshot?.payeeChangeEventsSincePrior, 1);

  const reader = readFileSync(resolve(REPO_ROOT, "lib/discovery/arc-state.ts"), "utf8");
  assert.match(reader, /baselineChecks/, "the live reader passes the kept checks before the window");
  const sql = readFileSync(resolve(REPO_ROOT, ARC_STATE_SQL_PATH), "utf8");
  assert.match(sql, /'coverageFrom'/);
  assert.match(sql, /'complete'/);
  assert.match(sql, /interval '72 hours'/);
});

test("monthly snapshot route enforces CRON_SECRET and calls insert-only writer", () => {
  const route = readFileSync(resolve(REPO_ROOT, "app/api/internal/discovery/arc-state-snapshot/route.ts"), "utf8");
  assert.match(route, /timingSafeEqual/);
  assert.match(route, /process\.env\.CRON_SECRET/);
  assert.match(route, /readLiveArcStateReport/);
  assert.match(route, /saveMonthlyArcStateSnapshot/);
  const workflow = readFileSync(resolve(REPO_ROOT, ".github/workflows/arc-state-snapshot.yml"), "utf8");
  assert.match(workflow, /\/api\/internal\/discovery\/arc-state-snapshot/);
  assert.match(workflow, /--fail-with-body/);
  assert.match(workflow, /Sec-GPC: 1/);
});
