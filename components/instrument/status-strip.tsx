/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { getCachedArcOfferIndexSummary } from "@/lib/discovery/arc-offer-summary-cache";
import { formatUtcMinute } from "./format";
import { VEYRA_IDENTITY } from "./identity";

/**
 * The black faceplate above the header, an aside so it sits in a landmark
 * like the rest of the page. It states what the instrument is
 * connected to and when the index was last read; it never states a result.
 * When the index summary cannot be read the strip says so instead of showing
 * a stale or invented time.
 */
export async function StatusStrip() {
  const summary = await getCachedArcOfferIndexSummary();
  const asOf = formatUtcMinute(summary?.asOf);
  const live = Boolean(summary && asOf);

  return (
    <aside className="ins-strip" aria-label="Instrument status" data-testid="instrument-status">
      <div className="ins-wrap ins-strip-row">
        <div>
          {live ? <i className="ins-live" aria-hidden="true" /> : null}
          <b>{live ? "Index live" : "Index not reported"}</b>
        </div>
        {asOf ? (
          <div>
            <span>As of</span> <b>{asOf}</b>
          </div>
        ) : null}
        <div className="ins-strip-wide">
          <span>Network</span> <b>{VEYRA_IDENTITY.networkName} · {VEYRA_IDENTITY.network}</b>
        </div>
        {VEYRA_IDENTITY.agentId !== null ? (
          <div className="ins-strip-wide">
            <span>ERC-8004</span> <b>Agent #{VEYRA_IDENTITY.agentId}</b>
          </div>
        ) : null}
        <div className="ins-strip-wide">
          <span>Checks are unpaid</span> <b>0 USDC per check</b>
        </div>
      </div>
    </aside>
  );
}
