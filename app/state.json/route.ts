/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { NextResponse, type NextRequest } from "next/server";
import { getCachedArcStatePayload } from "@/lib/discovery/arc-state-cache";
import { ARC_STATE_MONTH_PATTERN, readArcStateSnapshot } from "@/lib/discovery/arc-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The live figures, labelled kind:"live" with computedAt, computed by the same
 * function /state renders from. Each is recomputed every 10 minutes on its own
 * schedule, so the two can be a few minutes apart; computedAt says which
 * reading this is. `?month=YYYY-MM` serves that month's stored snapshot
 * instead, labelled kind:"snapshot", so the two are never confused.
 */
export async function GET(request: NextRequest) {
  const month = request.nextUrl.searchParams.get("month");
  if (month !== null) {
    if (!ARC_STATE_MONTH_PATTERN.test(month)) {
      return NextResponse.json(
        { error: "month_invalid", message: "`month` must be YYYY-MM." },
        { status: 400, headers: NO_STORE },
      );
    }
    let snapshot;
    try {
      snapshot = await readArcStateSnapshot(month);
    } catch {
      return NextResponse.json(
        { error: "state_unavailable", message: "Stored Arc x402 snapshots are temporarily unavailable." },
        { status: 503, headers: NO_STORE },
      );
    }
    if (!snapshot) {
      return NextResponse.json(
        { error: "snapshot_not_found", message: `No stored snapshot for ${month}.` },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(snapshot, {
      status: 200,
      headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=3600" },
    });
  }

  const payload = await getCachedArcStatePayload();
  if (!payload) {
    return NextResponse.json(
      { error: "state_unavailable", message: "Arc x402 state metrics are temporarily unavailable." },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": "public, max-age=600, stale-while-revalidate=600",
    },
  });
}
