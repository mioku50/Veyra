/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { unstable_cache } from "next/cache";
import { readArcOfferIndexSummary } from "./arc-offer-index.ts";
import { index7dFromSummary, readLiveArcStateReport, type ArcStatePayload, type ArcStateReport } from "./arc-state.ts";

export type { ArcStateIndex7d, ArcStatePayload } from "./arc-state.ts";

/* One entry, so the page and the JSON can never show two different readings.
   They used to be cached apart and disagreed for minutes at a time. */
const loadCachedPayload = unstable_cache(
  async (): Promise<ArcStatePayload> => {
    const now = new Date();
    const [report, summary] = await Promise.all([
      readLiveArcStateReport(now),
      readArcOfferIndexSummary(now).catch(() => null),
    ]);
    if (!report) throw new Error("arc_state_report_unavailable");
    return { ...report, index7d: index7dFromSummary(summary) };
  },
  ["arc-state-payload-v2"],
  { revalidate: 600 },
);

/** The live report plus the 7-day index, labelled kind:"live" with computedAt. */
export async function getCachedArcStatePayload(): Promise<ArcStatePayload | null> {
  try {
    return await loadCachedPayload();
  } catch {
    return null;
  }
}

/** The same object getCachedArcStatePayload returns, typed as the report. */
export async function getCachedArcStateReport(): Promise<ArcStateReport | null> {
  return getCachedArcStatePayload();
}
