/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import { useRef, type ReactNode } from "react";
import { useFoldBelow760 } from "./use-fold-below-760";

/** A 44px <details> row with its counts in the summary. Open on desktop,
 *  collapsed on phones. */
export function Fold({ id, summary, children }: { id?: string; summary: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useFoldBelow760(ref);
  return (
    <details ref={ref} id={id} className="ins-fold" open>
      <summary>
        <span className="ins-label">{summary}</span>
      </summary>
      <div className="ins-fold-body">{children}</div>
    </details>
  );
}
