/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/** The reticle: the one drawn mark on the Instrument surface. It inherits the
 *  text colour, so it is ink on paper and paper on the faceplate. */
export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true" focusable="false">
      <circle cx="13" cy="13" r="11.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="13" cy="13" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M13 0v7M13 19v7M0 13h7M19 13h7" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
