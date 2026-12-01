/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * How a finished check scrolls its readout into view: smoothly, unless the
 * reader asked the system for reduced motion, in which case it jumps. The CSS
 * already stops the blinking status square under the same setting; a scroll
 * started from script has to ask for itself.
 */
export function resultScrollBehavior(): ScrollBehavior {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "auto";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
