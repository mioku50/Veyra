/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import {
  parseArcStateSnapshotArgs,
  readLiveArcStateReport,
  saveMonthlyArcStateSnapshot,
  type ArcStateSnapshotArgs,
} from "../lib/discovery/arc-state.ts";

/* Arguments first, before any read or write: --at with a write is refused
   here, so a backdated rerun can never replace a stored month. */
let args: ArcStateSnapshotArgs;
try {
  args = parseArcStateSnapshotArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}

const report = await readLiveArcStateReport(args.at ?? new Date());
if (!report) {
  throw new Error("Could not compute live Arc x402 state report.");
}

if (args.dryRun) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const saved = await saveMonthlyArcStateSnapshot(report);
  console.log(JSON.stringify({ saved, latency: report.latency, drift: report.drift, concentration: { top1Host: report.concentration.top1Host, top1Share: report.concentration.top1Share, top5Share: report.concentration.top5Share } }, null, 2));
  if (!saved.inserted) {
    console.log(`A snapshot for ${saved.snapshotMonth.slice(0, 7)} is already stored. It was left as it was; nothing was written.`);
  }
}
