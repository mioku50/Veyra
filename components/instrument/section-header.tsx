/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ReactNode } from "react";

/** "§02  Title ───────── meta": number, title, an ink rule and right-aligned meta
 *  (the window and the time of the figures below it). */
export function SectionHeader({ n, id, title, meta }: { n: string; id: string; title: ReactNode; meta?: ReactNode }) {
  return (
    <div className="ins-sh">
      <span className="ins-sh-n">§{n}</span>
      <h2 id={id}>{title}</h2>
      {meta ? <span className="ins-sh-meta">{meta}</span> : null}
    </div>
  );
}

/** A boxed window badge, "7 D", next to every figure that has a window. */
export function WindowBadge({ days }: { days: number }) {
  return (
    <span className="ins-win">
      <span aria-hidden="true">{days} D</span>
      <span className="sr-only">, {days}-day window</span>
    </span>
  );
}
