/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import type { Metadata } from "next";
import Link from "next/link";
import { formatUnits } from "viem";
import { formatUtcMinute } from "@/components/instrument/format";
import { SectionHeader } from "@/components/instrument/section-header";
import { countText, latestCheckLabel, listTruncatedNote, readIndexView } from "@/components/instrument/state-view";
import { ARC_INDEX_WINDOW_ROW_CAP, listArcOfferIndex } from "@/lib/discovery/arc-offer-index";
import { getCachedArcOfferIndexSummary } from "@/lib/discovery/arc-offer-summary-cache";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { SITE_OPEN_GRAPH_IMAGE } from "@/lib/home-metadata";
import { ARC_OPENAPI_PATH } from "@/lib/x402/trust-api/arc-mainnet";

const title = "Check an Arc x402 endpoint";
const description = "Find Arc Mainnet x402 endpoints and inspect their live payment challenge, USDC price and payee.";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${VEYRA_ORIGIN}/check` },
  openGraph: { title, description, url: `${VEYRA_ORIGIN}/check`, images: [SITE_OPEN_GRAPH_IMAGE] },
};

type SearchParams = Promise<{ q?: string | string[]; page?: string | string[]; method?: string | string[] }>;

type MethodFilter = "" | "GET" | "POST";

/** ?method= as the search form sends it: GET, POST, or empty for all. */
function readMethod(value: string | string[] | undefined): MethodFilter {
  const raw = typeof value === "string" ? value.trim().toUpperCase() : "";
  return raw === "GET" || raw === "POST" ? raw : "";
}

function pageHref(term: string, page: number, method: MethodFilter) {
  const params = new URLSearchParams();
  if (term) params.set("q", term);
  if (method) params.set("method", method);
  if (page > 1) params.set("page", String(page));
  return params.size ? `/check?${params}` : "/check";
}

/** The highest page the page links reach (?page= takes up to three digits). */
const LAST_PAGE = 999;

function listedPrice(amount: string) {
  try {
    const value = formatUnits(BigInt(amount), 6);
    return value === "0" ? "0 / per request" : value;
  } catch {
    return "—";
  }
}

function pathOf(resource: string) {
  try {
    const url = new URL(resource);
    return url.pathname;
  } catch {
    return resource;
  }
}

export default async function ArcOfferIndex({ searchParams }: { searchParams: SearchParams }) {
  const search = await searchParams;
  const candidate = typeof search.q === "string" ? search.q.trim().slice(0, 120) : "";
  const term = candidate.replace(/[^a-zA-Z0-9.:/ -]/g, "");
  const page = typeof search.page === "string" && /^\d{1,3}$/.test(search.page)
    ? Math.max(1, Number(search.page)) : 1;
  // The method choice round-trips through the URL and the page links, and the
  // index query applies it, so a GET or POST list holds only those listings.
  const method = readMethod(search.method);
  const [index, summary] = await Promise.all([
    listArcOfferIndex(page, term, { method: method || null }),
    getCachedArcOfferIndexSummary(),
  ]);
  // The size of the whole 7-day index, from the summary the status strip reads.
  const size = readIndexView(summary);
  const asOf = formatUtcMinute(size?.asOf);
  const sizeTruncated = size?.truncated === true;
  const truncatedNote = listTruncatedNote({
    readCapped: sizeTruncated,
    pagesEnd: Boolean(index?.more) && page >= LAST_PAGE,
    rowCap: ARC_INDEX_WINDOW_ROW_CAP,
    lastPage: LAST_PAGE,
  });
  const listName = method ? `${method} listings` : "Listings";

  return (
    <main className="ins-wrap ins-checkidx">
      <header className="ins-page-head">
        <p className="ins-label">§ Index — Arc Mainnet x402 listings</p>
        <h1>Check an Arc x402 endpoint</h1>
        <p className="ins-lede">
          Every listing the catalogues publish for Arc Mainnet USDC. Open one to run a free preflight against its live
          402 challenge. Veyra requests the challenge without sending USDC.
        </p>
      </header>

      <section className="ins-sec" aria-labelledby="index-table-heading">
        <SectionHeader
          n="01"
          id="index-table-heading"
          title={term ? <>{listName} matching &ldquo;{term}&rdquo;</> : listName}
          meta={<>page {page} · {method ? `${method} only` : "GET and POST"} · listed in the last 7 days</>}
        />
        {size && size.listings !== null ? (
          <p className="ins-label ins-idx-size" data-testid="index-size">
            7-day index · {countText(size.listings, sizeTruncated)} listings
            {size.hosts !== null ? <> · {countText(size.hosts, sizeTruncated)} hosts</> : null}
            {asOf ? <> · as of {asOf}</> : null}
          </p>
        ) : null}
        <form method="get" action="/check" role="search" className="ins-panel ins-search">
          <label className="ins-f ins-f-url">
            <span className="ins-label">Search by host or path</span>
            <input name="q" defaultValue={term} type="search" maxLength={120} autoComplete="off" spellCheck={false} />
          </label>
          <label className="ins-f ins-search-method">
            <span className="ins-label">Method</span>
            <span className="ins-f-select">
              <select name="method" defaultValue={method}>
                <option value="">All</option>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
              </select>
              <svg className="ins-chev" width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">
                <path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </span>
          </label>
          <div className="ins-search-run">
            <button type="submit" className="ins-btn">
              Search
            </button>
          </div>
        </form>

        {!index ? (
          <p role="status" className="ins-fine">
            The endpoint index is not available right now. That says nothing about any endpoint.
          </p>
        ) : !index.items.length ? (
          <p role="status" className="ins-fine">
            {term || method
              ? `No indexed ${method ? `${method} ` : ""}endpoints matched your search.`
              : "There are no endpoints on this page yet."}
          </p>
        ) : (
          <>
            {!index.latestChecksRead ? (
              <p role="status" className="ins-fine">
                The latest checks could not be read right now, so the last result is not shown. That says nothing
                about any endpoint.
              </p>
            ) : null}
            {/* On a phone the last columns sit off-screen inside the region. */}
            <p className="ins-label ins-scroll-hint" aria-hidden="true">
              scrolls →
            </p>
            <div className="ins-table-wrap ins-idx-table" tabIndex={0} role="region" aria-label="Arc Mainnet x402 listings">
              <table className="ins-table">
                <thead>
                  <tr>
                    <th scope="col">Host and path</th>
                    <th scope="col">Method</th>
                    <th scope="col" className="ins-num">Listed, USDC</th>
                    <th scope="col">Last check</th>
                    <th scope="col">Last result</th>
                  </tr>
                </thead>
                <tbody>
                  {index.items.map((item) => {
                    const latest = item.latestCheck;
                    const lastChecked = formatUtcMinute(latest?.checkedAt ?? item.last_checked_at ?? null);
                    return (
                      <tr key={item.resource_key}>
                        <td>
                          <Link href={`/check/${item.resource_key}`} className="ins-link ins-row-link">
                            <b>{item.hostname}</b>
                            <span>{pathOf(item.resource)}</span>
                          </Link>
                        </td>
                        <td>{item.method}</td>
                        <td className="ins-num">{listedPrice(item.listed_amount)}</td>
                        <td>{lastChecked ?? "awaiting first check"}</td>
                        <td>{latestCheckLabel(latest, index.latestChecksRead)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(page > 1 || index?.more) && (
          <nav aria-label="Endpoint pages" className="ins-lrow">
            {page > 1 && (
              <Link href={pageHref(term, page - 1, method)} className="ins-link ins-tap">
                ← Previous page
              </Link>
            )}
            {index?.more && page < LAST_PAGE && (
              <Link href={pageHref(term, page + 1, method)} className="ins-link ins-tap">
                Next page →
              </Link>
            )}
          </nav>
        )}
        {truncatedNote ? (
          <p className="ins-fine ins-trunc" role="note" data-testid="list-truncated">
            <b>List truncated.</b> {truncatedNote}
          </p>
        ) : null}
        <p className="ins-fine">
          Listings come from public x402 catalogues. A listing is not an
          endorsement; the checks test the payment challenge only, not delivery after payment.{" "}
          <Link href={ARC_OPENAPI_PATH} className="ins-link">
            Trust API reference
          </Link>
        </p>
      </section>
    </main>
  );
}
