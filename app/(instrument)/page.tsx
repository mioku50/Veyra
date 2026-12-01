/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Metadata } from "next";
import Link from "next/link";
import { CheckReadoutSlot, CheckSession, EndpointChecker } from "@/components/home/endpoint-checker";
import { NovaReturnBanner } from "@/components/home/nova-return-banner";
import { BarList } from "@/components/instrument/bar-list";
import { BlockCodeList, BlockStrip } from "@/components/instrument/block-strip";
import { EXAMPLE_BLOCK, EXAMPLE_PASS } from "@/components/instrument/examples";
import { formatUtcMinute, formatUtcSecond } from "@/components/instrument/format";
import { IntegrationTabs } from "@/components/instrument/integration-tabs";
import { LEGACY_EXAMPLE_NOTE } from "@/components/instrument/plain-language";
import { ReadoutPanel } from "@/components/instrument/readout-panel";
import { SectionHeader, WindowBadge } from "@/components/instrument/section-header";
import {
  coverageLine,
  formatInt,
  formatShare,
  payeeDataLine,
  readIndexView,
  readStateView,
} from "@/components/instrument/state-view";
import { ARC_INDEX_WINDOW_ROW_CAP } from "@/lib/discovery/arc-offer-index";
import { getCachedArcOfferIndexSummary } from "@/lib/discovery/arc-offer-summary-cache";
import { getCachedArcStateReport } from "@/lib/discovery/arc-state-cache";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { HOME_DESCRIPTION, HOME_HEADLINE, HOME_LEDE, HOME_LEDE_SHORT, HOME_TITLE, SITE_OPEN_GRAPH_IMAGE } from "@/lib/home-metadata";
import { TRUST_API_MAX_BUDGET_USDC } from "@/lib/x402/trust-api/verdict";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: `${VEYRA_ORIGIN}/` },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: `${VEYRA_ORIGIN}/`,
    images: [SITE_OPEN_GRAPH_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [SITE_OPEN_GRAPH_IMAGE],
  },
};

/**
 * The front door, in the Instrument direction: the check first, then one real
 * (expired) readout, one real BLOCK, the 7-day index and a State of Arc x402
 * teaser. Details live on /check/<key> and /state; this page stays short.
 *
 * Every figure carries its window and the time it was computed. The PASS and
 * BLOCK examples are stored production responses, tagged EXPIRED, never a
 * live answer.
 */
/** One index gauge. When the read behind it stopped at the row cap the count
 *  is a lower bound, and the gauge says "at least" above the figure. The
 *  sub-line is part of the description, inside the dd. */
function CountGauge({ value, lowerBound, sub }: { value: number | null; lowerBound: boolean; sub: string }) {
  return (
    <dd>
      {value === null ? "—" : (
        <>
          {lowerBound ? <small className="ins-idx-floor">at least </small> : null}
          {formatInt(value)}
        </>
      )}
      <span className="ins-idx-sub">{sub}</span>
    </dd>
  );
}

export default async function HomePage() {
  const [summary, report] = await Promise.all([getCachedArcOfferIndexSummary(), getCachedArcStateReport()]);
  const index = readIndexView(summary);
  // The 7-day read stopped at its row cap: every count below is a lower bound.
  const indexFloor = index?.truncated === true;
  const state = readStateView(report);
  const dataLine = payeeDataLine(state);
  const passIssued = formatUtcSecond(EXAMPLE_PASS.view.issuedAt);
  const blockIssued = formatUtcSecond(EXAMPLE_BLOCK.view.issuedAt);

  return (
    <main className="ins-wrap ins-home">
      <NovaReturnBanner />

      <CheckSession>
        {/* Source order is the phone order: headline, the form, then the
            details and the integrations. On a wide screen the grid puts the
            headline and details on the left and the form and integrations on
            the right (styles/instrument.css, .ins-hero). */}
        <section className="ins-hero" aria-labelledby="home-headline">
          <div className="ins-hero-head">
            <p className="ins-label">§01 — Free x402 preflight · Arc Mainnet</p>
            <h1 id="home-headline">{HOME_HEADLINE}.</h1>
            {/* A phone shows the short lede here and the full one after the form;
                display:none keeps a screen reader to one of them at a time. */}
            <p className="ins-lede">
              <span className="ins-lede-full">{HOME_LEDE}</span>
              <span className="ins-lede-short">{HOME_LEDE_SHORT}</span>
            </p>
          </div>
          {/* /#check (the header's "Check") lands on the form and its URL field. */}
          <div className="ins-hero-form" id="check">
            <EndpointChecker maxBudget={TRUST_API_MAX_BUDGET_USDC} />
          </div>
          <div className="ins-hero-aside">
            <p className="ins-lede ins-lede-aside">{HOME_LEDE}</p>
            <dl className="ins-spec">
              <div>
                <dt className="ins-label">Cost</dt>
                <dd>0 USDC</dd>
              </div>
              <div>
                <dt className="ins-label">Probes</dt>
                <dd>unpaid</dd>
              </div>
              <div>
                <dt className="ins-label">Output</dt>
                <dd>pass / block</dd>
              </div>
              <div>
                <dt className="ins-label">Valid for</dt>
                <dd>5 min</dd>
              </div>
            </dl>
            <ol className="ins-steps" aria-label="How the check works">
              <li>
                <b>Probe</b>Unpaid requests, no payment header.
              </li>
              <li>
                <b>Read the 402</b>Network, price, payee, method.
              </li>
              <li>
                <b>Compare</b>Your budget; catalogue and saved checks when they exist.
              </li>
              <li>
                <b>Answer</b>PASS, or BLOCK with the codes.
              </li>
            </ol>
            {dataLine ? (
              <p className="ins-dataline">
                <span className="ins-label">
                  From the State of Arc x402 · {dataLine.windowDays}-day window
                  {dataLine.computedAt ? ` · computed ${formatUtcMinute(dataLine.computedAt)}` : ""}
                </span>
                {dataLine.text}{" "}
                <Link className="ins-link" href="/state">
                  Read the breakdown
                </Link>
              </p>
            ) : null}
          </div>
          <div className="ins-hero-int">
            <IntegrationTabs maxBudget={TRUST_API_MAX_BUDGET_USDC} />
          </div>
        </section>

        <section id="readout" className="ins-sec" aria-labelledby="readout-heading">
          <CheckReadoutSlot maxBudget={TRUST_API_MAX_BUDGET_USDC}>
            <SectionHeader
              n="02"
              id="readout-heading"
              title="Readout — a real check, as returned"
              meta={<>expired example{passIssued ? ` · issued ${passIssued}` : ""} · run your own above</>}
            />
            <ReadoutPanel
              view={EXAMPLE_PASS.view}
              budgetUsdc={EXAMPLE_PASS.budgetUsdc}
              isExample
              capturedAt={EXAMPLE_PASS.capturedAt}
              idPrefix="example-pass"
            />
          </CheckReadoutSlot>
        </section>
      </CheckSession>

      <section className="ins-sec" aria-labelledby="block-heading">
        <SectionHeader
          n="03"
          id="block-heading"
          title={<>Same endpoint, budget {EXAMPLE_BLOCK.budgetUsdc} USDC</>}
          meta={<>a real BLOCK{blockIssued ? ` · issued ${blockIssued}` : ""} · expired</>}
        />
        {EXAMPLE_BLOCK.view.checksSource === "legacy" ? (
          <p className="ins-legacy-note ins-legacy-note-solo" role="note">
            {LEGACY_EXAMPLE_NOTE}
          </p>
        ) : null}
        <BlockStrip view={EXAMPLE_BLOCK.view} />
        <BlockCodeList view={EXAMPLE_BLOCK.view} />
      </section>

      <section className="ins-sec" id="index" aria-labelledby="index-heading">
        <SectionHeader
          n="04"
          id="index-heading"
          title="Observed Arc x402 index"
          meta={
            index?.asOf ? (
              <>
                7-day window · as of {formatUtcMinute(index.asOf)}
                {indexFloor ? " · lower bounds" : ""}
              </>
            ) : (
              "not reported"
            )
          }
        />
        {index ? (
          <>
            <dl className="ins-idx">
              <div>
                <dt className="ins-label">Arc Mainnet listings</dt>
                <CountGauge value={index.listings} lowerBound={indexFloor} sub="catalogued offers" />
              </div>
              <div>
                <dt className="ins-label">Distinct hosts</dt>
                <CountGauge value={index.hosts} lowerBound={indexFloor} sub="hostnames, not operators" />
              </div>
              <div>
                <dt className="ins-label">
                  Unpaid checks <WindowBadge days={7} />
                </dt>
                <CountGauge value={index.checks7d} lowerBound={indexFloor} sub="probes, no payment" />
              </div>
              <div>
                <dt className="ins-label">
                  Valid Arc challenge <WindowBadge days={7} />
                </dt>
                <dd>
                  {index.arcChallengeRate7d !== null ? formatShare(index.arcChallengeRate7d) : "—"}
                  <span className="ins-idx-sub">
                    {index.arcChallengeChecks7d !== null && index.checks7d !== null
                      ? `${formatInt(index.arcChallengeChecks7d)} of ${indexFloor ? "the " : ""}${formatInt(index.checks7d)} checks${indexFloor ? " read" : ""}`
                      : "not reported"}
                  </span>
                </dd>
              </div>
            </dl>
            <p className="ins-fine">
              Sample: {coverageLine(index)}. Refreshed every 10 minutes from unpaid endpoint checks; no USDC is
              spent and delivery after payment is not tested. Observed by Veyra.
            </p>
            {indexFloor ? (
              <p className="ins-fine" role="note" data-testid="index-lower-bounds">
                The 7-day read stopped at its cap of {formatInt(ARC_INDEX_WINDOW_ROW_CAP)} rows, so these counts are
                lower bounds, and the valid-challenge rate is over the checks that were read.
              </p>
            ) : null}
          </>
        ) : (
          <p className="ins-fine" role="status">
            Index figures are not reported right now. That says nothing about any endpoint.
          </p>
        )}
        <p className="ins-lrow">
          <Link className="ins-link ins-tap" href="/check">
            Browse the index →
          </Link>
        </p>
      </section>

      <section className="ins-sec" id="state" aria-labelledby="state-heading">
        <SectionHeader
          n="05"
          id="state-heading"
          title="State of Arc x402"
          meta={
            state?.computedAt ? (
              <>
                {state.kind === "snapshot" ? "snapshot" : "live, recomputed every 10 minutes"} · computed{" "}
                {formatUtcMinute(state.computedAt)}
              </>
            ) : (
              "not reported"
            )
          }
        />
        {state && state.priceBuckets.length > 0 ? (
          <div className="ins-st">
            <BarList
              rows={state.priceBuckets}
              label={`Price per call — ${state.listings !== null ? formatInt(state.listings) : "—"} Arc Mainnet listings${
                state.listingsDays !== null ? `, ${state.listingsDays}-day window` : ""
              }`}
            />
            {state.hosts.length > 0 || state.sources.length > 0 ? (
              <div className="ins-st-hosts">
                {state.hosts.length > 0 ? (
                  <BarList
                    rows={state.hosts}
                    label={`Listings by host — top ${Math.min(5, state.hosts.length)} and the rest${
                      state.listingsDays !== null ? `, ${state.listingsDays}-day window` : ""
                    }`}
                    caption="A host is not an operator: one operator can run several hosts."
                  />
                ) : null}
                {state.sources.length > 0 ? (
                  <BarList
                    rows={state.sources}
                    label={`Where listings come from — a listing can appear in several catalogues${
                      state.listingsDays !== null ? `, ${state.listingsDays}-day window` : ""
                    }`}
                    caption={state.multiSourceCount !== null
                      ? `${formatInt(state.multiSourceCount)} listings appear in more than one catalogue.`
                      : undefined}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="ins-fine" role="status">
            The report is not available right now.
          </p>
        )}
        <p className="ins-lrow">
          <Link className="ins-link ins-tap" href="/state">
            Read the report →
          </Link>
          <a className="ins-link ins-tap" href="/state.json">
            state.json
          </a>
        </p>
      </section>

      <section className="ins-sec" aria-labelledby="nova-heading">
        <div className="ins-nova">
          <h2 className="ins-label" id="nova-heading">
            Also from Veyra
          </h2>
          <p>
            <strong>Nova</strong> — a personal monitoring agent on Arc. It reads Arc and Circle sources daily and asks
            you before any spend.
          </p>
          <Link className="ins-btn ins-btn-ghost" href="/nova">
            Open Nova
          </Link>
        </div>
      </section>
    </main>
  );
}
