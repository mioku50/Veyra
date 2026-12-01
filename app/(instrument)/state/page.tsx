/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import type { Metadata } from "next";
import Link from "next/link";
import { BarList } from "@/components/instrument/bar-list";
import { Breakable } from "@/components/instrument/breakable";
import { formatUtcMinute } from "@/components/instrument/format";
import { SectionHeader, WindowBadge } from "@/components/instrument/section-header";
import {
  countText,
  formatInt,
  formatShare,
  readSincePrior,
  readStateView,
  sincePriorIsLowerBound,
} from "@/components/instrument/state-view";
import { BRAND } from "@/lib/brand";
import { ARC_INDEX_WINDOW_ROW_CAP } from "@/lib/discovery/arc-offer-index";
import { ARC_STATE_SQL_GITHUB_URL, ARC_STATE_SQL_PATH } from "@/lib/discovery/arc-state";
import { getCachedArcStatePayload } from "@/lib/discovery/arc-state-cache";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";

export const dynamic = "force-dynamic";

const title = "State of Arc x402";
const description =
  `Observed Arc Mainnet x402 market metrics from ${BRAND.name}: active listings, live HTTP 402 validity, catalog drift, host concentration, pricing, and latency.`;

/* The card image stays at app/state/opengraph-image.tsx, outside the
   (instrument) route group: inside a group Next.js serves a metadata image
   under a hashed path (/state/opengraph-image-<hash>), and /state/opengraph-image
   is already a published URL. Outside the group it is not attached to this
   page automatically, so it is named here. */
const STATE_OPEN_GRAPH_IMAGE = {
  url: "/state/opengraph-image",
  type: "image/png",
  width: 1200,
  height: 630,
  alt: `State of Arc x402 · Observed by ${BRAND.name}`,
};

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${VEYRA_ORIGIN}/state` },
  openGraph: {
    title: `${title} | ${BRAND.name}`,
    description,
    url: `${VEYRA_ORIGIN}/state`,
    images: [STATE_OPEN_GRAPH_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${title} | ${BRAND.name}`,
    description,
    images: [STATE_OPEN_GRAPH_IMAGE],
  },
};

function rate(value: number | null): string {
  return value === null ? "—" : formatShare(value);
}

function rateDelta(delta: number | null): string {
  if (delta === null) return "—";
  const pct = (delta * 100).toFixed(1);
  return delta > 0 ? `+${pct} pp` : `${pct} pp`;
}

function intDelta(delta: number): string {
  return delta > 0 ? `+${formatInt(delta)}` : formatInt(delta);
}

function shortAddress(value: string): string {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

export default async function StateOfArcX402Page() {
  const report = await getCachedArcStatePayload();
  const view = readStateView(report);
  const computedAt = report ? formatUtcMinute(report.computedAt ?? report.snapshotAt) : null;
  const kindLine = report
    ? report.kind === "snapshot"
      ? `Snapshot ${report.snapshotMonth.slice(0, 7)} · computed ${computedAt ?? "—"}`
      : `Live, recomputed every 10 minutes · computed ${computedAt ?? "—"}`
    : null;
  const checksDays = report?.windows.checksDays ?? 30;
  const listingsDays = report?.windows.listingsDays ?? 7;
  const pairs = view?.payeeChangePairs ?? null;
  const index7d = report?.index7d ?? null;
  const index7dAsOf = index7d ? formatUtcMinute(index7d.asOf) : null;
  // The 7-day read stopped at its row cap: its counts are lower bounds.
  const index7dFloor = index7d?.truncated === true;
  /* Since the prior snapshot: when checks from before it were already deleted
     (they are kept 30 days), the transition counts start at coverageFrom and
     are lower bounds. */
  const sincePrior = readSincePrior(report);
  const sinceFloor = sincePriorIsLowerBound(sincePrior);
  const sinceFrom = formatUtcMinute(sincePrior?.coverageFrom);

  return (
    <main className="ins-wrap ins-state">
      <header className="ins-page-head">
        <p className="ins-label">Arc Mainnet · Observed by {BRAND.name}</p>
        <h1>State of Arc x402</h1>
        <p className="ins-lede">
          x402 endpoints catalogued for Arc Mainnet, tested with unpaid HTTP 402 requests. No USDC is sent, and
          delivery after payment is not tested.
        </p>
        {kindLine ? <p className="ins-label ins-kind">{kindLine}</p> : null}
        <p className="ins-lrow">
          <a href="/state.json" className="ins-link ins-tap">
            Download JSON (/state.json)
          </a>
          <a href={ARC_STATE_SQL_GITHUB_URL} target="_blank" rel="noreferrer" className="ins-link ins-tap">
            Published SQL ({ARC_STATE_SQL_PATH})
          </a>
          <Link href="/check" className="ins-link ins-tap">
            Browse the index
          </Link>
        </p>
      </header>

      {!report ? (
        <section className="ins-sec" role="status">
          <p className="ins-fine">
            The State of Arc x402 figures are not available right now. The methodology below still applies once the
            index store answers.
          </p>
        </section>
      ) : (
        <>
          <section className="ins-sec" aria-labelledby="state-overview-heading">
            <SectionHeader
              n="01"
              id="state-overview-heading"
              title="Index and unpaid checks"
              meta={<>{listingsDays}-day listings · {checksDays}-day checks · computed {computedAt ?? "—"}</>}
            />
            <dl className="ins-idx">
              <div>
                <dt className="ins-label">
                  Active listings <WindowBadge days={listingsDays} />
                </dt>
                <dd>
                  <span data-testid="state-listings">{formatInt(report.overview.listings)}</span>
                  <span className="ins-idx-sub">across {formatInt(report.overview.distinctHosts)} hosts</span>
                </dd>
              </div>
              <div>
                <dt className="ins-label">
                  Unpaid checks <WindowBadge days={checksDays} />
                </dt>
                <dd>
                  <span data-testid="state-checks">{formatInt(report.overview.checksInWindow)}</span>
                  <span className="ins-idx-sub">{formatInt(report.overview.distinctCheckedEndpoints)} distinct endpoints</span>
                </dd>
              </div>
              <div>
                <dt className="ins-label">
                  Valid Arc 402 <WindowBadge days={checksDays} />
                </dt>
                <dd>
                  <span data-testid="state-arc-challenge-rate">{rate(report.liveness.arcChallengeRate)}</span>
                  <span className="ins-idx-sub">
                    {formatInt(report.liveness.arcChallengeCount)} of {formatInt(report.overview.checksInWindow)} checks
                  </span>
                </dd>
              </div>
              <div>
                <dt className="ins-label">
                  Median latency <WindowBadge days={checksDays} />
                </dt>
                <dd>
                  <span data-testid="state-latency">{report.latency.medianMs !== null ? `${report.latency.medianMs} ms` : "—"}</span>
                  <span className="ins-idx-sub">
                    {report.latency.source === "arc_offer_checks"
                      ? `n = ${formatInt(report.latency.sampleSize)} unpaid checks`
                      : report.latency.source === "x402_endpoint_observations"
                        ? `fallback: n = ${formatInt(report.latency.sampleSize)} Arc probes`
                        : "no latency samples yet"}
                  </span>
                </dd>
              </div>
            </dl>
            <div className="ins-table-wrap ins-gap" tabIndex={0} role="region" aria-label="Liveness of unpaid checks">
              <table className="ins-table">
                <thead>
                  <tr>
                    <th scope="col">Liveness, {checksDays}-day window</th>
                    <th scope="col" className="ins-num">Rate</th>
                    <th scope="col" className="ins-num">Checks</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Reachable HTTP response</td>
                    <td className="ins-num">{rate(report.liveness.reachableRate)}</td>
                    <td className="ins-num">
                      {formatInt(report.liveness.reachableCount)} / {formatInt(report.overview.checksInWindow)}
                    </td>
                  </tr>
                  <tr>
                    <td>Returned HTTP 402</td>
                    <td className="ins-num">{rate(report.liveness.http402Rate)}</td>
                    <td className="ins-num">
                      {formatInt(report.liveness.http402Count)} / {formatInt(report.overview.checksInWindow)}
                    </td>
                  </tr>
                  <tr>
                    <td>Valid Arc Mainnet USDC challenge</td>
                    <td className="ins-num">{rate(report.liveness.arcChallengeRate)}</td>
                    <td className="ins-num">
                      {formatInt(report.liveness.arcChallengeCount)} / {formatInt(report.overview.checksInWindow)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="ins-sec" aria-labelledby="state-drift-heading">
            <SectionHeader
              n="02"
              id="state-drift-heading"
              title="Catalogue drift and payee changes"
              meta={<>live 402 vs catalogued terms · {checksDays}-day window</>}
            />
            <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Catalogue drift">
              <table className="ins-table">
                <thead>
                  <tr>
                    <th scope="col">Drift, per check</th>
                    <th scope="col" className="ins-num">Rate</th>
                    <th scope="col" className="ins-num">Checks</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Any catalogue drift</td>
                    <td className="ins-num" data-testid="state-drift-any">{rate(report.drift.anyRate)}</td>
                    <td className="ins-num">{formatInt(report.drift.anyCount)}</td>
                  </tr>
                  <tr>
                    <td>Payee differs from catalogue</td>
                    <td className="ins-num" data-testid="state-drift-payee">{rate(report.drift.paytoChangedRate)}</td>
                    <td className="ins-num">{formatInt(report.drift.paytoChangedCount)}</td>
                  </tr>
                  <tr>
                    <td>Price differs from catalogue</td>
                    <td className="ins-num" data-testid="state-drift-price">{rate(report.drift.priceChangedRate)}</td>
                    <td className="ins-num">{formatInt(report.drift.priceChangedCount)}</td>
                  </tr>
                  <tr>
                    <td>Rail differs from catalogue</td>
                    <td className="ins-num">{rate(report.drift.railChangedRate)}</td>
                    <td className="ins-num">{formatInt(report.drift.railChangedCount)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <h3 className="ins-subhead">Payee mismatches by payee pair</h3>
            <p className="ins-fine">
              A host is not an operator: one operator can run many hosts, so one payee change can show up on many
              checks. A per-check rate therefore overstates how many sellers change payee, so the mismatches are broken
              down by the pair of wallets involved: the catalogue payee and the live payee.
            </p>
            {pairs && pairs.length > 0 ? (
              <>
                {/* Wider than a phone screen: the last columns sit off-screen inside the region. */}
                <p className="ins-label ins-scroll-hint" aria-hidden="true">
                  scrolls →
                </p>
                <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Payee mismatches by payee pair">
                  <table className="ins-table">
                    <thead>
                      <tr>
                        <th scope="col">Payee pair</th>
                        <th scope="col" className="ins-num">Checks</th>
                        <th scope="col" className="ins-num">Share</th>
                        <th scope="col" className="ins-num">Endpoints</th>
                        <th scope="col" className="ins-num">Hosts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pairs.map((pair) => (
                        <tr key={pair.payees.join(":")}>
                          <td title={pair.payees.join(" ↔ ")}>
                            {shortAddress(pair.payees[0])} ↔ {shortAddress(pair.payees[1])}
                          </td>
                          <td className="ins-num">{formatInt(pair.events)}</td>
                          <td className="ins-num">{pair.share !== null ? formatShare(pair.share) : "—"}</td>
                          <td className="ins-num">{pair.endpoints !== null ? formatInt(pair.endpoints) : "—"}</td>
                          <td className="ins-num">{pair.hosts !== null ? formatInt(pair.hosts) : "not reported"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="ins-fine" role="status">
                {report.drift.paytoChangedCount === 0
                  ? "No payee mismatch in this window."
                  : "Breakdown not reported for these figures."}
              </p>
            )}
            <p className="ins-fine">
              {formatInt(report.drift.paytoChangedEndpoints ?? 0)} distinct endpoints had at least one payee mismatch in
              the {checksDays}-day window.
            </p>

            <div className="ins-st2">
              <div>
                <h3 className="ins-subhead">Within the {checksDays}-day window</h3>
                <p className="ins-fine">
                  {formatInt(report.changes.withinWindow.payeeChangeEvents)} payee transitions across{" "}
                  {formatInt(report.changes.withinWindow.endpointsWithPayeeChange)} endpoints;{" "}
                  {formatInt(report.changes.withinWindow.priceChangeEvents)} price transitions across{" "}
                  {formatInt(report.changes.withinWindow.endpointsWithPriceChange)} endpoints.{" "}
                  {formatInt(report.changes.withinWindow.endpointsWithMultipleChecks)} endpoints were checked more than
                  once.
                </p>
              </div>
              <div>
                <h3 className="ins-subhead">Since the prior stored snapshot</h3>
                {report.changes.sincePriorSnapshot ? (
                  <p className="ins-fine" data-testid="state-since-prior">
                    Compared with the {report.changes.sincePriorSnapshot.priorSnapshotMonth.slice(0, 7)} snapshot:
                    listings {intDelta(report.changes.sincePriorSnapshot.listingsDelta)}, hosts{" "}
                    {intDelta(report.changes.sincePriorSnapshot.distinctHostsDelta)}, drift rate{" "}
                    {rateDelta(report.changes.sincePriorSnapshot.driftAnyRateDelta)};{" "}
                    {sinceFloor ? (
                      <>
                        {countText(report.changes.sincePriorSnapshot.payeeChangeEventsSincePrior, true)} payee and{" "}
                        {countText(report.changes.sincePriorSnapshot.priceChangeEventsSincePrior, true)} price transitions
                        since {sinceFrom ?? "the oldest check still kept"} (older checks were deleted).
                      </>
                    ) : (
                      <>
                        {formatInt(report.changes.sincePriorSnapshot.payeeChangeEventsSincePrior)} payee and{" "}
                        {formatInt(report.changes.sincePriorSnapshot.priceChangeEventsSincePrior)} price transitions since.
                      </>
                    )}
                  </p>
                ) : (
                  <p className="ins-fine">
                    No earlier monthly snapshot is stored yet, so there is nothing to compare with.
                  </p>
                )}
              </div>
            </div>
          </section>

          <section className="ins-sec" aria-labelledby="state-market-heading">
            <SectionHeader
              n="03"
              id="state-market-heading"
              title="Prices, hosts and sources"
              meta={<>{listingsDays}-day listings · computed {computedAt ?? "—"}</>}
            />
            <div className="ins-st">
              {view && view.priceBuckets.length > 0 ? (
                <BarList
                  rows={view.priceBuckets}
                  label={`Listed price per call — ${formatInt(report.overview.listings)} listings, ${listingsDays}-day window`}
                  caption={`Exactly 0.10 USDC: ${rate(report.pricing.exactTenCentsShare)} (${formatInt(report.pricing.exactTenCentsCount)} of ${formatInt(report.overview.listings)}).`}
                />
              ) : (
                <p className="ins-fine">Price buckets not reported.</p>
              )}
              {view && view.hosts.length > 0 ? (
                <BarList
                  rows={view.hosts}
                  label={`Listings by host — top 5 and the rest, ${listingsDays}-day window`}
                  caption={`Top host ${rate(report.concentration.top1Share)} · top 5 ${rate(report.concentration.top5Share)}. A host is not an operator.`}
                />
              ) : (
                <p className="ins-fine">No active hosts in the window.</p>
              )}
            </div>
            <div className="ins-st2">
              {view && view.sources.length > 0 ? (
                <BarList
                  rows={view.sources}
                  label={`Catalogue sources — a listing can appear in several, ${listingsDays}-day window`}
                  caption={`${formatInt(report.sources.multiSourceCount)} listings appear in more than one source.`}
                />
              ) : null}
              <BarList
                rows={(["GET", "POST"] as const).map((method) => ({
                  id: method,
                  label: method,
                  count: report.methods[method].count,
                  share: report.methods[method].share,
                }))}
                label={`HTTP method — ${listingsDays}-day window`}
              />
            </div>
          </section>
        </>
      )}

      <section className="ins-sec" id="methodology" aria-labelledby="state-methodology-heading">
        <SectionHeader n="04" id="state-methodology-heading" title="Methodology" meta={<>Observed by {BRAND.name}</>} />
        <div className="ins-prose">
          <p>
            Every figure here is observed by {BRAND.name} from public catalogue listings and unpaid endpoint checks.
            Each check sends one unpaid HTTP request with the catalogued method, without payment credentials and
            without spending USDC. It reads only the live HTTP 402 payment challenge and says nothing about whether the
            seller delivers the result after payment.
          </p>
          <h3>Exclusions</h3>
          <ul>
            {(report?.methodology.exclusions ?? []).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <h3>Limitations</h3>
          <ul>
            {(report?.methodology.limitations ?? [])
              // Said once, in the paragraph below.
              .filter((line) => !line.startsWith("Only aggregates are stored"))
              .map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>
            Only aggregates are stored. Checks are deleted after 30 days and listings are overwritten, so these figures
            cannot be recomputed from the tables later. The published SQL at{" "}
            <a href={ARC_STATE_SQL_GITHUB_URL} target="_blank" rel="noreferrer" className="ins-link">
              {ARC_STATE_SQL_PATH}
            </a>{" "}
            shows how each figure is computed. <a href="/state.json" className="ins-link">/state.json</a> serves these
            figures as JSON, computed by the same function as this page; each is recomputed every 10 minutes on its own
            schedule, so the two can be a few minutes apart (compare <code>computedAt</code>).{" "}
            <code>/state.json?month=YYYY-MM</code> serves a stored monthly snapshot.
          </p>
        </div>
      </section>

      <section className="ins-sec" aria-labelledby="state-colophon-heading">
        <SectionHeader n="05" id="state-colophon-heading" title="Colophon" meta="every figure, its window and its time" />
        {/* Wider than a phone screen: the last columns sit off-screen inside the region. */}
        <p className="ins-label ins-scroll-hint" aria-hidden="true">
          scrolls →
        </p>
        <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Colophon table">
          <table className="ins-table">
            <thead>
              <tr>
                <th scope="col">Figure</th>
                <th scope="col">Window</th>
                <th scope="col">Computed</th>
                <th scope="col">JSON key</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["Active listings, hosts, prices, sources, methods", `${listingsDays} days`, computedAt, "overview.listings, pricing, concentration, sources, methods"],
                ["Unpaid checks, liveness, latency", `${checksDays} days`, computedAt, "overview.checksInWindow, liveness, latency"],
                ["Catalogue drift and payee pairs", `${checksDays} days`, computedAt, "drift, drift.payeeChangePairs"],
                [
                  "Changes since the prior snapshot",
                  sinceFloor ? `since ${sinceFrom ?? "the oldest check still kept"}; lower bounds` : "since the prior stored month",
                  computedAt,
                  "changes.sincePriorSnapshot",
                ],
                [
                  "Home page index gauges",
                  index7dFloor
                    ? `7 days; lower bounds (a read stopped at its cap of ${formatInt(ARC_INDEX_WINDOW_ROW_CAP)} rows)`
                    : "7 days",
                  index7dAsOf,
                  "index7d",
                ],
              ].map(([figure, window, at, key]) => (
                <tr key={figure as string}>
                  <td>{figure}</td>
                  <td>{window}</td>
                  <td>{at ?? "not reported"}</td>
                  <td>
                    <code className="ins-tokens">
                      <Breakable text={key as string} />
                    </code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ins-fine">
          {report?.kind === "snapshot"
            ? "These figures are a stored monthly snapshot and do not change."
            : "These figures are live: recomputed from the tables every 10 minutes, not a stored monthly snapshot."}{" "}
          <a href="/state.json" className="ins-link">
            /state.json
          </a>{" "}
          ·{" "}
          <a href={ARC_STATE_SQL_GITHUB_URL} target="_blank" rel="noreferrer" className="ins-link">
            {ARC_STATE_SQL_PATH}
          </a>
        </p>
      </section>
    </main>
  );
}
