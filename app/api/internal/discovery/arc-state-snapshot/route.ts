/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { readLiveArcStateReport, saveMonthlyArcStateSnapshot } from "@/lib/discovery/arc-state";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Captures the current month's immutable State of Arc x402 snapshot into
 * public.arc_state_snapshots (insert-only; an existing month is never
 * overwritten). Triggered monthly by .github/workflows/arc-state-snapshot.yml.
 */
export async function POST(request: NextRequest) {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const secret = process.env.CRON_SECRET?.trim();
  const expected = Buffer.from(secret ? `Bearer ${secret}` : "");
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const headers = { "Cache-Control": "no-store" };
  try {
    const report = await readLiveArcStateReport(new Date());
    if (!report) {
      return NextResponse.json({ error: "arc_state_unavailable" }, { status: 503, headers });
    }
    const saved = await saveMonthlyArcStateSnapshot(report);
    return NextResponse.json(saved, { status: 200, headers });
  } catch {
    return NextResponse.json({ error: "arc_state_snapshot_failed" }, { status: 503, headers });
  }
}
