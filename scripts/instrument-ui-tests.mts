/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/* Instrument surface tests. Run by import from scripts/frontend-ux-tests.mts,
   which the release gate already runs, so this file needs no npm script.

   Shell: the route group, the path list CommandCenterLayout uses to step
   aside, the scoped tokens (light and both dark selectors), the IBM Plex
   fonts, the header order, the 44px targets and the footer faceplate. */

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  INSTRUMENT_NAV,
  currentInstrumentHref,
  isInstrumentPath,
} from "../lib/navigation/instrument.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const GROUP = "app/(instrument)";

function filesUnder(path: string): string[] {
  const absolute = resolve(root, path);
  if (!existsSync(absolute)) return [];
  if (statSync(absolute).isFile()) return [absolute];
  return readdirSync(absolute).flatMap((name) => filesUnder(join(path, name)));
}

/* ── Route group ── */
for (const path of ["page.tsx", "layout.tsx", "fonts.ts", "not-found.tsx", "check/page.tsx",
  "check/[resourceKey]/page.tsx", "check/[resourceKey]/live-verdict.tsx", "state/page.tsx"]) {
  assert(existsSync(resolve(root, GROUP, path)), `${GROUP}/${path} must exist`);
}
for (const path of ["app/page.tsx", "app/check", "app/state/page.tsx"]) {
  assert(!existsSync(resolve(root, path)), `${path} moved into ${GROUP}/ and must not be duplicated`);
}
// Inside a route group Next.js serves a metadata image under a hashed path, so
// the published /state/opengraph-image URL keeps its file outside the group and
// the state page names it in its metadata.
assert(existsSync(resolve(root, "app/state/opengraph-image.tsx")), "/state/opengraph-image keeps its URL");
assert(!existsSync(resolve(root, GROUP, "state/opengraph-image.tsx")), "no hashed duplicate of the state card");
assert(read(`${GROUP}/state/page.tsx`).includes('url: "/state/opengraph-image"'), "the state page names its card image");
// Route handlers stay outside the group.
assert(existsSync(resolve(root, "app/state.json/route.ts")), "/state.json stays a route handler outside the group");

// Exactly one root layout: the group layout must not render <html> or <body>.
const groupLayout = read(`${GROUP}/layout.tsx`);
assert(!/<html|<body/.test(groupLayout), "the group layout is nested, not a second root layout");
assert(groupLayout.includes('data-surface="instrument"'), "the group layout scopes the instrument tokens");
assert(groupLayout.includes("instrumentFontVariables"), "the group layout applies the IBM Plex variables");
for (const part of ["<StatusStrip", "<InstrumentNav", "{children}", "<InstrumentFooter"]) {
  assert(groupLayout.includes(part), `the group layout renders ${part}`);
}
assert(
  groupLayout.indexOf("<StatusStrip") < groupLayout.indexOf("<InstrumentNav") &&
    groupLayout.indexOf("<InstrumentNav") < groupLayout.indexOf("{children}") &&
    groupLayout.indexOf("{children}") < groupLayout.indexOf("<InstrumentFooter"),
  "strip, header, page, footer, in that order",
);
// Each page owns its <main>; the layout must not add a second one.
assert(!groupLayout.includes("<main"), "the group layout renders no <main>");

/* ── Paths owned by the surface ── */
// Every page under the group maps to a path isInstrumentPath accepts, so no
// instrument page is ever wrapped in the legacy shell as well.
const pageRoutes = filesUnder(GROUP)
  .filter((file) => file.endsWith("/page.tsx"))
  .map((file) => {
    const segments = relative(resolve(root, GROUP), dirname(file)).split(/[\\/]/).filter(Boolean)
      .filter((segment) => !/^\(.+\)$/.test(segment))
      .map((segment) => (/^\[.+\]$/.test(segment) ? "sample-key" : segment));
    return "/" + segments.join("/");
  });
assert(pageRoutes.includes("/"), "the home page is in the group");
for (const route of pageRoutes) {
  assert(isInstrumentPath(route), `${route} is an instrument page but isInstrumentPath rejects it`);
}
for (const path of ["/", "/check", "/check/arc-abc123", "/state", "/developers", "/check/"]) {
  assert.equal(isInstrumentPath(path), true, path);
}
for (const path of [null, undefined, "", "/nova", "/agent", "/memory", "/console", "/console/agents",
  "/state.json", "/check/a/b", "/checkout", "/states", "/developers/x", "/run", "/arc", "/trust"]) {
  assert.equal(isInstrumentPath(path), false, String(path));
}

/* ── Navigation ── */
assert.deepEqual(
  INSTRUMENT_NAV.map((item) => [item.label, item.href]),
  [
    ["Check", "/#check"],
    ["Index", "/check"],
    ["State of Arc x402", "/state"],
    ["API & MCP", "/developers"],
    ["Nova", "/nova"],
  ],
  "header order: Check, Index, State of Arc x402, API & MCP, Nova last",
);
assert.equal(currentInstrumentHref("/"), "/#check");
assert.equal(currentInstrumentHref("/check"), "/check");
assert.equal(currentInstrumentHref("/check/arc-abc123"), "/check");
assert.equal(currentInstrumentHref("/state"), "/state");
assert.equal(currentInstrumentHref("/developers"), "/developers");
assert.equal(currentInstrumentHref("/state.json"), null);

const shellLayout = read("components/layout/layout.tsx");
assert(shellLayout.includes("isInstrumentPath(pathname)"), "CommandCenterLayout steps aside on instrument paths");
const bypass = shellLayout.slice(shellLayout.indexOf("if (isInstrumentPath(pathname))"));
assert(bypass.indexOf("return <ArcWalletProvider>{children}</ArcWalletProvider>") < bypass.indexOf("<Topbar"),
  "the bypass returns before the Topbar is rendered");

const nav = read("components/instrument/instrument-nav.tsx");
assert(nav.includes('"use client"'), "the header needs the pathname for aria-current");
assert(/<details[^>]*className="ins-menu"/.test(nav), "the mobile menu is a native <details>");
assert(nav.includes('aria-current={item.href === current ? "page" : undefined}'));
assert(!/lucide-react/.test(nav), "no icon library on the instrument surface");

/* ── Tokens ── */
const css = read("styles/instrument.css");
const globals = read("app/globals.css");
assert(
  globals.indexOf('@import "../styles/surface.css"') < globals.indexOf('@import "../styles/instrument.css"') &&
    globals.indexOf('@import "tailwindcss"') < globals.indexOf('@import "../styles/instrument.css"'),
  "instrument.css is imported after tailwindcss and surface.css",
);

function block(selectorStart: string): string {
  const start = css.indexOf(selectorStart);
  assert(start >= 0, `instrument.css is missing ${selectorStart}`);
  const open = css.indexOf("{", start);
  return css.slice(open, css.indexOf("}", open));
}

const LIGHT = {
  paper: "#f5f5f1", panel: "#ffffff", sunk: "#edede7", ink: "#0e0f0c", "ink-2": "#3a3b36",
  "ink-3": "#5e5f58", field: "#86877f", rule: "#d3d3cb", pass: "#0a6b3a", "pass-wash": "#e6f1e9",
  block: "#b0241b", "block-wash": "#fae9e6", face: "#0e0f0c", "face-ink": "#f5f5f1",
};
const DARK = {
  paper: "#0d0e0c", ink: "#edede7", "ink-3": "#9a9b93", field: "#76776f", pass: "#5ccb8d", block: "#ff8a7e",
  // The faceplate inverts in dark mode.
  face: "#edede7", "face-ink": "#0d0e0c",
};

const light = block('[data-surface="instrument"] {');
for (const [name, hex] of Object.entries(LIGHT)) {
  assert(new RegExp(`--${name}:\\s*${hex};`, "i").test(light), `light --${name} must be ${hex}`);
}
for (const alias of ["--background: var(--h-paper)", "--foreground: var(--h-ink)", "--card: var(--h-panel)",
  "--primary: var(--h-ink)", "--destructive: var(--h-block)", "--border: var(--h-rule)", "--input: var(--h-field)",
  "--ring: var(--h-ink)", "--radius: 2px", "--font-sans: var(--font-plex-sans)", "--font-mono: var(--font-plex-mono)"]) {
  assert(light.includes(alias), `the surface aliases ${alias}`);
}
assert(light.includes("font-variant-numeric: tabular-nums"), "tabular numerals across the surface");

const mediaDark = block(':root:not([data-theme="light"]) [data-surface="instrument"]:not([data-theme="light"])');
const attrDark = block(':root[data-theme="dark"] [data-surface="instrument"]:not([data-theme="light"]),');
assert(css.includes('[data-surface="instrument"][data-theme="dark"] {'), "data-theme=dark on the wrapper swaps too");
assert(/@media \(prefers-color-scheme: dark\)\s*{\s*:root:not\(\[data-theme="light"\]\) \[data-surface="instrument"\]/.test(css),
  "the media-query dark set is guarded by :not([data-theme=light])");
for (const dark of [mediaDark, attrDark]) {
  for (const [name, hex] of Object.entries(DARK)) {
    assert(new RegExp(`--${name}:\\s*${hex};`, "i").test(dark), `dark --${name} must be ${hex}`);
  }
  assert(dark.includes("color-scheme: dark"));
}
assert.equal(mediaDark.replace(/\s+/g, " "), attrDark.replace(/\s+/g, " "), "both dark selectors carry the same set");

// The violet sky and starfield never show behind an instrument page.
const ground = block('body:has([data-surface="instrument"]) {');
assert(ground.includes("background-image: none") && ground.includes("#f5f5f1") && ground.includes("color-scheme: light"));
assert(css.includes('body:has([data-surface="instrument"]:not([data-theme="light"]))'), "dark ground follows the same guard");

// Only the surface is re-themed; the legacy :root palette is untouched.
assert(!/^:root\s*{/m.test(css), "instrument.css must not redefine :root tokens");
for (const name of ["paper", "panel", "sunk", "ink", "ink-2", "ink-3", "field", "rule", "pass", "pass-wash",
  "block", "block-wash", "face", "face-ink", "face-ink-2"]) {
  assert(css.includes(`--color-${name}: var(--${name});`), `Tailwind colour --color-${name}`);
}
assert(/prefers-reduced-motion: no-preference\)\s*{\s*\.ins-live/.test(css), "the live square blinks only without reduced motion");
assert(/\[data-surface="instrument"\] :focus-visible\s*{\s*outline: 2px solid var\(--ink\)/.test(css), "2px ink focus ring");

/* ── 44px targets in the shell ── */
for (const selector of [".ins-tap {", ".ins-btn {", ".ins-links a {", ".ins-menu > summary {", ".ins-footer li a {", ".ins-brand {"]) {
  assert(/min-height: (4[4-9]|[5-9]\d)px/.test(block(selector)), `${selector} must be at least 44px tall`);
}
assert(/min-height: (4[4-9]|[5-9]\d)px/.test(block(".ins-menu-drop a {")), "menu entries are at least 44px tall");

/* ── Fonts ── */
const fonts = read(`${GROUP}/fonts.ts`);
assert(fonts.includes('from "next/font/google"'));
assert(/IBM_Plex_Sans\(\{[\s\S]*variable: "--font-plex-sans"/.test(fonts));
assert(/IBM_Plex_Mono\(\{[\s\S]*variable: "--font-plex-mono"[\s\S]*weight: \["400", "500", "600", "700"\]/.test(fonts));
assert(!read("app/layout.tsx").includes("IBM_Plex"), "Plex is loaded for the instrument surface only");

/* ── Status strip and footer ── */
const strip = read("components/instrument/status-strip.tsx");
assert(strip.includes("getCachedArcOfferIndexSummary"), "the strip's time is the index summary's asOf");
assert(strip.includes("Index not reported"), "the strip says so when the summary is unavailable");
const footer = read("components/instrument/instrument-footer.tsx");
const identity = read("components/instrument/identity.ts");
assert(identity.includes("VEYRA_ARC_AGENT_ID") && identity.includes('"/.well-known/agent-registration.json"'));
assert(/0xd770ed6a[0-9a-f]{56}/.test(identity), "the mint transaction is the full hash");
assert(footer.includes("ERC-8004 · Agent #${agentId}") && footer.includes("Registration file"));
assert(footer.includes("never pays and never holds funds"));

/* ── Copy rules ── */
const FORBIDDEN = /\b(verified|safe|guaranteed|trusted)\b/i;
for (const file of [...filesUnder("components/instrument"), resolve(root, GROUP, "layout.tsx"),
  resolve(root, GROUP, "not-found.tsx"), resolve(root, "lib/navigation/instrument.ts")]) {
  if (!/\.(tsx?|css)$/.test(file)) continue;
  const source = readFileSync(file, "utf8");
  const match = source.match(FORBIDDEN);
  assert(!match, `${relative(root, file)} says "${match?.[0]}"`);
  assert(!/lucide-react/.test(source), `${relative(root, file)} imports an icon library`);
}

console.log("[instrument-ui-test] passed: route group, instrument paths, header order, scoped light/dark tokens, ground, 44px targets, Plex fonts, status strip and footer faceplate");
