/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import Link from "next/link";

/* notFound() from /check/[resourceKey] lands here, inside the instrument
   shell, instead of falling through to the violet root 404. A listing that
   dropped out of the 7-day index window is the usual reason, so the page
   offers the index search right away. */
export default function InstrumentNotFound() {
  return (
    <main className="ins-wrap" style={{ paddingBlock: "72px" }}>
      <p className="ins-label">HTTP 404 · not found</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">This page does not exist.</h1>
      <p className="mt-4 max-w-xl text-ink-2">
        The address may be mistyped, or the endpoint is no longer in the Arc index, which keeps a listing for 7 days
        after a catalogue last lists it. Search the index by host or path, or check any x402 endpoint by URL.
      </p>
      <form method="get" action="/check" role="search" aria-label="Search the Arc index" className="ins-panel ins-search mt-8 max-w-2xl">
        <label className="ins-f ins-f-url">
          <span className="ins-label">Search the Arc index by host or path</span>
          <input name="q" type="search" maxLength={120} autoComplete="off" spellCheck={false} />
        </label>
        <div className="ins-search-run">
          <button type="submit" className="ins-btn">
            Search
          </button>
        </div>
      </form>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link className="ins-btn" href="/#check">
          Check an endpoint
        </Link>
        <Link className="ins-btn ins-btn-ghost" href="/check">
          Browse the index
        </Link>
      </div>
    </main>
  );
}
