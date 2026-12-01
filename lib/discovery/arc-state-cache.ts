/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { unstable_cache } from "next/cache";
import { getCachedArcOfferIndexSummary } from "./arc-offer-summary-cache.ts";
import { index7dFromSummary, readLiveArcStateReport, type ArcStatePayload, type ArcStateReport } from "./arc-state.ts";

export type { ArcStateIndex7d, ArcStatePayload } from "./arc-state.ts";

/* The report, cached under one function and one key that /state and
   /state.json both read. Within one server instance, and wherever the data
   cache is shared (as on Vercel), they read the same entry. Instances that
   each keep their own in-memory cache can still hold readings a few minutes
   apart until each one revalidates.

   The 7-day index is not cached in here: a failed read used to be stored as
   index7d:null for the whole ten minutes while the home page showed figures. */
const loadCachedReport = unstable_cache(
  async (): Promise<ArcStateReport> => {
    const report = await readLiveArcStateReport(new Date());
    if (!report) throw new Error("arc_state_report_unavailable");
    return report;
  },
  ["arc-state-report-v3"],
  { revalidate: 600 },
);

/**
 * The live report plus the 7-day index, labelled kind:"live" with computedAt.
 * index7d comes from the summary entry the home page reads
 * (arc-offer-summary-cache.ts). Its loader throws on a failed read, so the
 * last good summary stays cached instead of an empty one, and index7d is null
 * only while no summary has been read at all.
 */
export async function getCachedArcStatePayload(): Promise<ArcStatePayload | null> {
  const [report, summary] = await Promise.all([
    loadCachedReport().catch(() => null),
    getCachedArcOfferIndexSummary(),
  ]);
  if (!report) return null;
  return { ...report, index7d: index7dFromSummary(summary) };
}

/** The same payload getCachedArcStatePayload returns, typed as the report. */
export async function getCachedArcStateReport(): Promise<ArcStateReport | null> {
  return getCachedArcStatePayload();
}
