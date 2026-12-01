/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";

/* A render error on an instrument page lands here, inside the instrument
   layout, so the header, the strip and the footer stay and the visitor has a
   way on. Without it the error fell to app/error.tsx, which replaces this
   layout and, on these paths, has no navigation at all. retry() fetches and
   renders the page again. */
export default function InstrumentError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="ins-wrap" style={{ paddingBlock: "72px" }}>
      <p className="ins-label">Error · this page could not be shown</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Something went wrong.</h1>
      <p className="mt-4 max-w-xl text-ink-2">
        This page failed to load. That says nothing about any endpoint. Try again, or check an endpoint from the
        home page.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" className="ins-btn" onClick={() => retry()}>
          Try again
        </button>
        <Link className="ins-btn ins-btn-ghost" href="/#check">
          Check an endpoint
        </Link>
        <Link className="ins-btn ins-btn-ghost" href="/check">
          Browse the index
        </Link>
      </div>
    </main>
  );
}
