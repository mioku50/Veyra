/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { formatInt, formatShare, type BarRow } from "./state-view";

const ROW = 42;
const TOP = 8;
const AXIS = 18;
/** The longest bar takes this share of the width, so its value label still fits beside it on a phone. */
const LONGEST = 60;

function tickStep(maxPercent: number): number {
  for (const step of [5, 10, 20, 25, 50]) {
    if (maxPercent / step <= 4) return step;
  }
  return 100;
}

/**
 * A server-rendered bar list: mono label above each bar, the count and share
 * beside it. Geometry is in percent so it fits any width; text is in pixels
 * so it never scales. One bar may be highlighted in ink; the rest are ink-3.
 * The whole chart is one image with every value spelled out in its label.
 */
export function BarList({ rows, label, caption }: { rows: BarRow[]; label: string; caption?: string }) {
  const shares = rows.map((row) => (row.share ?? 0) * 100);
  const maxPercent = Math.max(...shares, 1);
  const scale = LONGEST / maxPercent;
  const step = tickStep(maxPercent);
  const ticks: number[] = [];
  for (let value = 0; value * scale <= 100 && ticks.length < 5; value += step) ticks.push(value);
  const height = TOP + rows.length * ROW + AXIS;
  const ariaLabel = `${label}: ${rows
    .map((row) => `${row.label} ${formatInt(row.count)}${row.share !== null ? ` (${formatShare(row.share)})` : ""}`)
    .join("; ")}`;

  return (
    <figure className="ins-chart">
      <figcaption className="ins-label">{label}</figcaption>
      <svg width="100%" height={height} role="img" aria-label={ariaLabel} className="ins-chart-svg">
        {ticks.map((value, index) => {
          const x = `${(value * scale).toFixed(2)}%`;
          return (
            <g key={value}>
              <line x1={x} x2={x} y1={TOP} y2={height - AXIS + 2} stroke="var(--rule)" strokeWidth="1" />
              <svg x={x} y={height - 4} overflow="visible">
                <text x="0" y="0" fontSize="11" textAnchor={index === 0 ? "start" : "middle"} fill="var(--ink-3)">
                  {value}%
                </text>
              </svg>
            </g>
          );
        })}
        {rows.map((row, index) => {
          const top = TOP + index * ROW;
          const width = `${(((row.share ?? 0) * 100) * scale).toFixed(2)}%`;
          return (
            <g key={row.id}>
              <text x="0" y={top + 12} fontSize="12" fill="var(--ink-2)">
                {row.label}
              </text>
              <rect x="0" y={top + 18} width={width} height="14" fill={row.highlight ? "var(--ink)" : "var(--ink-3)"} />
              <svg x={width} y={top + 18} overflow="visible">
                <text x="8" y="12" fontSize="12" fontWeight="600" fill="var(--ink)">
                  {formatInt(row.count)}
                  {row.share !== null ? ` · ${formatShare(row.share)}` : ""}
                </text>
              </svg>
            </g>
          );
        })}
      </svg>
      {caption ? <p className="ins-chart-cap">{caption}</p> : null}
    </figure>
  );
}
