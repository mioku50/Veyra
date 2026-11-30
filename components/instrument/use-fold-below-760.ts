/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import { useEffect, type RefObject } from "react";

/** Folds start open, so the server render and a reader without JavaScript see
 *  everything. On a phone (below 760px) they close once after mount, which
 *  keeps the readout to the stamp, the measurements and the box. */
export function useFoldBelow760(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof window.matchMedia !== "function") return;
    if (window.matchMedia("(max-width: 759px)").matches) element.open = false;
  }, [ref]);
}
