/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { STAMP_WORD } from "./plain-language";

/** PREFLIGHT / PASS (pass colour, check stroke) or PREFLIGHT / BLOCK (block
 *  colour, cross). Colour is never the only signal: the word and the stroke
 *  carry the same answer. */
export function Stamp({ result, compact = false }: { result: "pass" | "block"; compact?: boolean }) {
  const size = compact ? 18 : 26;
  return (
    <div
      className={`ins-stamp ins-stamp-${result}${compact ? " ins-stamp-compact" : ""}`}
      role="img"
      aria-label={result === "pass" ? "Preflight pass" : "Preflight block"}
    >
      {result === "pass" ? (
        <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
          <path d="M5 15.5l6.5 6.5L25 8.5" fill="none" stroke="currentColor" strokeWidth="3.5" />
        </svg>
      ) : (
        <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="3" />
        </svg>
      )}
      <span>
        <small>Preflight</small>
        {STAMP_WORD[result]}
      </span>
    </div>
  );
}

/** The stamp joined to its tally cell: "0 / N block conditions tripped", N from the response. */
export function StampTally({ result, tripped, total }: { result: "pass" | "block"; tripped: number; total: number }) {
  return (
    <div className="ins-srow">
      <Stamp result={result} />
      <div className="ins-srow-tally">
        <b>
          {tripped} / {total}
        </b>
        <span className="ins-label">block conditions tripped</span>
      </div>
    </div>
  );
}
