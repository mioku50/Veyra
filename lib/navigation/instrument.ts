/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The public Instrument surface: which paths it owns and what its header
 * links to.
 *
 * app/(instrument)/layout.tsx draws the status strip, header and footer for
 * these paths, and CommandCenterLayout returns them bare (no Topbar, no
 * sidebars, no bottom bar) so a page never shows two navigations. A new page
 * under app/(instrument)/ must be added to isInstrumentPath as well; the
 * frontend tests compare the two.
 */

export type InstrumentNavItem = {
  href: string;
  label: string;
  /** Pathnames on which this entry is the current page. */
  match: (pathname: string) => boolean;
};

export const INSTRUMENT_NAV = [
  { href: "/#check", label: "Check", match: (pathname: string) => pathname === "/" },
  {
    href: "/check",
    label: "Index",
    match: (pathname: string) => pathname === "/check" || pathname.startsWith("/check/"),
  },
  { href: "/state", label: "State of Arc x402", match: (pathname: string) => pathname === "/state" },
  { href: "/developers", label: "API & MCP", match: (pathname: string) => pathname === "/developers" },
  // Secondary and last: Nova is a separate product with its own shell.
  { href: "/nova", label: "Nova", match: (pathname: string) => pathname === "/nova" || pathname.startsWith("/nova/") },
] as const satisfies ReadonlyArray<InstrumentNavItem>;

/** Exact paths served by app/(instrument)/. /state.json and /check.json-style
 *  machine paths are deliberately not here: they are route handlers. */
export const INSTRUMENT_EXACT_PATHS = ["/", "/check", "/state", "/developers"] as const;

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "") || "/";
  return pathname;
}

export function isInstrumentPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = normalize(pathname);
  if ((INSTRUMENT_EXACT_PATHS as readonly string[]).includes(path)) return true;
  // /check/<resourceKey>: exactly one segment below /check.
  return /^\/check\/[^/]+$/.test(path);
}

export function currentInstrumentHref(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const path = normalize(pathname);
  return INSTRUMENT_NAV.find((item) => item.match(path))?.href ?? null;
}
