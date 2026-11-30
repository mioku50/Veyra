/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import Link from "next/link";

/* notFound() from /check/[resourceKey] lands here, inside the instrument
   shell, instead of falling through to the violet root 404. */
export default function InstrumentNotFound() {
  return (
    <main className="ins-wrap" style={{ paddingBlock: "72px" }}>
      <p className="ins-label">HTTP 404 · not found</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">This page does not exist.</h1>
      <p className="mt-4 max-w-xl text-ink-2">
        The address may be mistyped, or the endpoint is not in the Arc index. You can still check any x402
        endpoint by URL.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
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
