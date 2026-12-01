/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { formatUnits } from "viem";
import { formatUtcMinute } from "@/components/instrument/format";
import { SectionHeader } from "@/components/instrument/section-header";
import { readArcOfferDetail, type ArcOfferCheck } from "@/lib/discovery/arc-offer-index";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { SITE_OPEN_GRAPH_IMAGE } from "@/lib/home-metadata";
import { ARC_TRUST_API } from "@/lib/x402/trust-api/arc-mainnet";
import { TRUST_API_MAX_BUDGET_USDC } from "@/lib/x402/trust-api/verdict";
import { LiveVerdictForm } from "./live-verdict";

export const dynamic = "force-dynamic";
const readOffer = cache(readArcOfferDetail);
const sourceLabels = { circle: "Circle Discovery", bazaar: "Coinbase Bazaar", erc8004: "Arc ERC-8004" };

type Props = { params: Promise<{ resourceKey: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { resourceKey } = await params;
  const offer = await readOffer(resourceKey);
  if (offer.state === "missing") return { title: "Listing not found", robots: { index: false } };
  if (offer.state !== "found") return { title: "Arc endpoint check", robots: { index: false } };
  const title = `x402 check for ${offer.listing.hostname}`;
  const description = "Arc Mainnet USDC price, payee and HTTP 402 observations from Veyra.";
  const url = `${VEYRA_ORIGIN}/check/${resourceKey}`;
  const lastCheckedAt = offer.listing.last_checked_at;
  const fresh = lastCheckedAt && Date.now() - Date.parse(lastCheckedAt) < 3 * 86_400_000;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, images: [SITE_OPEN_GRAPH_IMAGE] },
    robots: { index: Boolean(fresh), follow: true },
  };
}

function price(amount: string | null) {
  if (amount === null) return "not quoted for this request";
  try {
    return `${formatUnits(BigInt(amount), 6)} USDC`;
  } catch {
    return "—";
  }
}

function resultLabel(check: ArcOfferCheck) {
  if (check.drift.length) return "Terms differ from the catalogue";
  if (check.arc_challenge) return "Arc Mainnet USDC challenge seen";
  if (check.http_status === 402) return "402 without a usable Arc Mainnet USDC option";
  if (check.http_status !== null) return `HTTP ${check.http_status} · no 402 challenge`;
  return check.error_category === "timeout" ? "Request timed out" : "Endpoint unreachable";
}

export default async function ArcOfferDetail({ params }: Props) {
  const { resourceKey } = await params;
  const offer = await readOffer(resourceKey);
  if (offer.state === "missing") notFound();

  if (offer.state === "unavailable") {
    return (
      <main className="ins-wrap">
        <header className="ins-page-head">
          <p className="ins-label">§ Index — listing</p>
          <h1>Endpoint check not available</h1>
          <p className="ins-lede">The index could not be read right now. That says nothing about the endpoint.</p>
          <p className="ins-lrow">
            <Link href="/check" className="ins-link ins-tap">
              ← Browse Arc endpoints
            </Link>
          </p>
        </header>
      </main>
    );
  }

  const { listing, checks } = offer;
  /* The live check sends the listing's URL as listed, trailing slash kept: the
     verdict requests the URL as given and looks the listing up under its own
     key first, so a "/quote/" listing is checked as "/quote/". */
  const listedAt = formatUtcMinute(listing.listed_at);
  return (
    <main className="ins-wrap ins-listing">
      <p className="ins-lrow ins-crumb">
        <Link href="/check" className="ins-link ins-tap">
          ← Index
        </Link>
      </p>
      {/* A header inside main has no landmark role, so it takes no aria-labelledby; its h1 names the page. */}
      <header className="ins-panel ins-face">
        <div className="ins-pbar">
          <span>Listing · Arc Mainnet · USDC</span>
          <span>{listedAt ? `indexed ${listedAt}` : "indexed —"}</span>
        </div>
        <div className="ins-face-body">
          <h1 id="listing-heading" className="ins-anywhere">
            {listing.hostname}
          </h1>
          <p className="ins-target ins-anywhere">
            <span className="ins-method">{listing.method}</span>
            <code>{listing.resource}</code>
          </p>
          <dl className="ins-defs">
            <div>
              <dt>Listed price</dt>
              <dd>
                {price(listing.listed_amount)} · {listing.listed_rail === "wallet" ? "wallet" : "Circle Gateway"}
              </dd>
            </div>
            <div>
              <dt>Listed payee</dt>
              <dd className="ins-mono ins-anywhere">{listing.listed_payee}</dd>
            </div>
            <div>
              <dt>Listed by</dt>
              <dd>{listing.sources.map((source) => sourceLabels[source]).join(" · ")}</dd>
            </div>
          </dl>
        </div>
      </header>

      <section className="ins-sec" aria-labelledby="live-heading">
        <SectionHeader n="01" id="live-heading" title="Live preflight" meta="free · unpaid requests, no payment header · valid 5 min" />
        <LiveVerdictForm
          key={listing.resource_key}
          resource={listing.resource}
          method={listing.method}
          listedPrice={formatUnits(BigInt(listing.listed_amount), 6)}
          maxBudget={TRUST_API_MAX_BUDGET_USDC}
        />
      </section>

      <section className="ins-sec" aria-labelledby="saved-heading">
        <SectionHeader
          n="02"
          id="saved-heading"
          title="Saved unpaid checks"
          meta={checks ? `latest ${checks.length} · each with its time` : "not reported"}
        />
        {checks === null ? (
          <p role="status" className="ins-fine">
            Saved checks are not available right now.
          </p>
        ) : checks.length === 0 ? (
          <p role="status" className="ins-fine">
            No saved check yet.
          </p>
        ) : (
          <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Saved unpaid checks table">
            <table className="ins-table">
              <thead>
                <tr>
                  <th scope="col">Checked</th>
                  <th scope="col">Result</th>
                  <th scope="col">Live price</th>
                  <th scope="col">Live payee</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((check) => (
                  <tr key={check.checked_at}>
                    <td>
                      <time dateTime={check.checked_at}>{formatUtcMinute(check.checked_at) ?? check.checked_at}</time>
                    </td>
                    <td>
                      {resultLabel(check)}
                      {check.drift.length > 0 ? (
                        <span className="ins-cell-sub">
                          {check.drift.map((code) => code.replaceAll("_", " ")).join(", ")} · catalogue {price(check.listed_amount)}
                          {check.drift.includes("payto_changed") ? ` · catalogue payee ${check.listed_payee}` : ""}
                        </span>
                      ) : null}
                    </td>
                    <td>{price(check.live_amount)}</td>
                    <td className="ins-anywhere">{check.live_payee ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ins-fine">
          These checks cover the endpoint and its payment challenge. They are no evidence of settlement or of delivery
          after payment.
        </p>
      </section>

      <section className="ins-sec" aria-labelledby="history-heading">
        <div className="ins-nova">
          <h2 className="ins-label" id="history-heading">
            Endpoint history · {ARC_TRUST_API.history.priceUsdc} USDC on Arc
          </h2>
          <p>
            Observed latency, uptime, price and payee changes on Arc Mainnet over time, from the paid{" "}
            <code>{ARC_TRUST_API.history.path}</code> endpoint. Your own x402 client pays it under your own rules.
          </p>
          <Link className="ins-btn ins-btn-ghost" href="/developers">
            API &amp; MCP
          </Link>
        </div>
      </section>
    </main>
  );
}
