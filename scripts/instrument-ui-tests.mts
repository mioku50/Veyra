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
import {
  GUARD_INSTALL,
  GUARD_MIN_VERSION,
  GUARD_NOT_PUBLISHED_NOTE,
  GUARD_OLD_VERSION_WARNING,
  GUARD_PUBLISHED,
  INTEGRATION_SNIPPETS,
  SNIPPET_ORIGIN,
} from "../components/instrument/integration-snippets.ts";
import {
  CONDITION_SENTENCE,
  EMPTY_URL_PROMPT,
  EMPTY_URL_USE_EXAMPLE,
  HEADLINE,
  LEGACY_EXAMPLE_NOTE,
  LEGEND,
  MEASURING_LINE,
  METHOD_AUTO_LABEL,
  NEXT_IF_YOU_PAY,
  NO_ANSWER_HEADLINE,
  PASS_DOES_NOT_MEAN,
  PREFLIGHT_MEANING,
  PROBED_AS_GIVEN,
  REASON_DETAIL,
  REASON_LABEL,
  NOTE_DETAIL,
  OBSERVATIONS_COUNT_LIMIT,
  SOURCE_DETAIL,
  STATUS_DETAIL,
  TRIPPED_SENTENCE,
  blockCodeCaption,
  evaluatedLine,
  friendlyVerdictError,
  headline,
  measurementRows,
  methodHint,
  nextSteps,
  noAnswerCopy,
  noPayableChallengeAdvice,
  observationsLine,
  payeeSentence,
  reasonLabel,
  referenceSourceLabel,
  tallyLine,
  targetLine,
  verdictSentences,
} from "../components/instrument/plain-language.ts";
import { HOME_LEDE, HOME_LEDE_SHORT } from "../lib/home-metadata.ts";
import {
  countText,
  coverageLine,
  latestCheckLabel,
  listTruncatedNote,
  payeeDataLine,
  readIndexView,
  readSincePrior,
  readStateView,
  sincePriorIsLowerBound,
} from "../components/instrument/state-view.ts";
import {
  PREFLIGHT_CHECK_SCHEMA,
  PREFLIGHT_MEANING_SENTENCE,
  PUBLISHED_NOT_REPORTED_REASONS,
  PUBLISHED_PREFLIGHT_CODES,
  PUBLISHED_PREFLIGHT_NOTE_CODES,
  PUBLISHED_REFERENCE_SOURCES,
} from "../lib/x402/trust-api/preflight-schema.ts";
import {
  PREFLIGHT_BLOCKING_CODES,
  PREFLIGHT_PASS_DISCLAIMER,
  buildRefusalPreflight,
  buildVerdictPreflight,
  type BuildPreflightInput,
} from "../lib/x402/trust-api/preflight.ts";
import { CIRCLE_ALLOWLIST_SCOPE_WARNING } from "../lib/x402/trust-api/circle-policy.ts";
import {
  CONTRACT_BLOCKING_CODES,
  NOT_REPORTED_REASONS,
  LEGACY_BLOCKING_CODES,
  LEGACY_NOT_REPORTED,
  payeeStatus,
  readVerdictView,
  type NoAnswerView,
  type ReadoutView,
  type VerdictView,
} from "../components/instrument/verdict-view.ts";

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

/* ── Readout: readVerdictView state mapping ── */
// Fixtures follow the stage-2 contract (api_contract §1–4 and §7). Addresses
// are full and lowercase, as the API returns them.
const PAYEE = "0x8e558e15a0bc6e79b753b7d5db38faf0011a1002";
const ARC_USDC = "0x3600000000000000000000000000000000000000";
const RESOURCE = "https://api.aisa.one/apis/v2/apollo/labels";
const NOTES = [
  { code: "missing_input_schema", detail: "Challenge and catalog do not declare an input schema." },
  { code: "missing_output_schema", detail: "Challenge and catalog do not declare an output schema." },
  { code: "provider_undocumented", detail: "No provider documentation URL is declared." },
  { code: "no_reputation_data", detail: "No historical Veyra reputation data is available for this counterparty." },
];
const OVER_BUDGET_DETAIL = "Quoted price 0.100000 USDC exceeds caller budget 0.010000 USDC.";

/** A 200 body as production returns it today: preflight without checks, and
 *  the policy fields the readout must ignore. */
function legacyBody(preflight: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    verdictVersion: "veyra-trust-api-verdict-v1",
    policyVersion: "veyra-trust-policy-v1",
    resource: RESOURCE,
    resourceKey: "arc-abc",
    method: "GET",
    decision: "ALLOW_WITH_LIMITS",
    granted: true,
    payTo: PAYEE,
    network: "eip155:5042",
    priceUsdc: 0.1,
    maxExposureUsdc: 0.1,
    probe: { reachable: true, respondedWith402: true, challengeParseable: true, httpStatus: 402, latencyMs: 265,
      integrityScore: 75, catalogDrift: [], criticalFailure: null, failedChecks: [] },
    evidence: { coverage: 50, observedDimensions: ["protocol_integrity"], missingDimensions: ["veyra_reputation"],
      statisticalEvidenceAvailable: true, observations: 17 },
    alerts: [],
    reasons: [],
    explanation: "Veyra would pay up to 0.100000 USDC here.",
    evidenceHash: "0xa0588bab00000000000000000000000000000000000000000000000000c7f4c6",
    issuedAt: "2026-11-30T17:13:30.000Z",
    expiresAt: "2026-11-30T17:18:30.000Z",
    signed: false,
    clearance: null,
    upgrade: { reason: "…", endpoint: "/api/x402/v1/arc/history", priceUsdc: 0.005, network: "eip155:5042" },
    preflight,
    ...extra,
  };
}

const clear = (code: string, extra: Record<string, unknown> = {}) => ({ code, status: "clear", ...extra });
const contractChecks = (overBudget: Record<string, unknown>) => [
  clear("endpoint_unreachable", { measured: "HTTP 402 in 265 ms" }),
  clear("no_402_response", { measured: 402 }),
  clear("challenge_unparseable", { measured: "x402 v2, integrity 75/100" }),
  clear("critical_failure"),
  clear("arc_mainnet_usdc_missing", { measured: "eip155:5042", reference: { source: "arc_mainnet", value: ARC_USDC } }),
  clear("multiple_arc_offers", { measured: 1 }),
  overBudget,
  clear("payto_differs_from_catalog", { measured: PAYEE,
    reference: { source: "arc_offer_index", value: PAYEE, observedAt: "2026-11-30T12:00:04Z" } }),
  { code: "payto_differs_from_last_check", status: "not_reported", reason: "no_saved_check", measured: PAYEE },
];
const OFFER = { scheme: "exact", network: "eip155:5042", asset: ARC_USDC, payTo: PAYEE, amountAtomic: "100000", maxTimeoutSeconds: 60 };
const MEANING = "pass means no concrete reason not to pay was found. It is not an endorsement of the seller and does not test delivery after payment. Veyra never pays and never holds funds; payment happens in your own x402 client under your own rules.";

const asReadout = (view: VerdictView): ReadoutView => {
  assert.notEqual(view.kind, "no_answer", "expected a readout");
  return view as ReadoutView;
};
const asNoAnswer = (view: VerdictView): NoAnswerView => {
  assert.equal(view.kind, "no_answer", "expected no answer");
  return view as NoAnswerView;
};
const statuses = (view: ReadoutView) => Object.fromEntries(view.checks.map((check) => [check.code, check.status]));

assert.equal(LEGACY_BLOCKING_CODES.length, 8);
assert.equal(CONTRACT_BLOCKING_CODES.length, 9);
assert.deepEqual(CONTRACT_BLOCKING_CODES.filter((code) => code !== "multiple_arc_offers"), [...LEGACY_BLOCKING_CODES],
  "the contract adds multiple_arc_offers and keeps the legacy order");
for (const code of CONTRACT_BLOCKING_CODES) {
  assert(CONDITION_SENTENCE[code] && TRIPPED_SENTENCE[code], `${code} has a plain sentence`);
}

// Legacy PASS (no checks): payto_* not reported, the rest clear, N = 8.
const legacyPass = asReadout(readVerdictView(200, legacyBody({ result: "pass", blocking: [], notes: NOTES })));
assert.equal(legacyPass.kind, "verdict");
assert.equal(legacyPass.result, "pass");
assert.equal(legacyPass.checksSource, "legacy");
assert.deepEqual(legacyPass.checks.map((check) => check.code), [...LEGACY_BLOCKING_CODES]);
for (const check of legacyPass.checks) {
  const payee = check.code.startsWith("payto_");
  assert.equal(check.status, payee ? "not_reported" : "clear", check.code);
  assert.equal(check.reason, payee ? LEGACY_NOT_REPORTED : null, check.code);
}
assert.deepEqual(legacyPass.summary, { total: 8, tripped: 0, clear: 6, notReported: 2 });
assert.equal(headline(legacyPass), "No concrete reason not to pay.");
assert.equal(tallyLine(legacyPass), "0 / 8 block conditions tripped");
assert.equal(evaluatedLine(legacyPass), "Evaluated 6 / 8 · 2 not reported");
assert.equal(reasonLabel(LEGACY_NOT_REPORTED), "not reported by the API");
assert.equal(payeeStatus(legacyPass), "not_reported", "no payee comparison is claimed without checks");
const legacyRows = measurementRows(legacyPass, 1);
assert.deepEqual(legacyRows.map((row) => row.field), ["Reachability", "402 challenge", "Network", "Price", "Payee", "Method"]);
assert.equal(legacyRows.find((row) => row.key === "payee")?.result, "○ none reported");
assert.equal(legacyRows.find((row) => row.key === "price")?.result, "✓ within");
assert.equal(legacyRows.find((row) => row.key === "price")?.compared, "Your budget 1.000000 USDC");
assert.equal(legacyRows.find((row) => row.key === "reachability")?.measured, "HTTP 402");
assert.equal(legacyPass.offer?.source, "verdict", "without preflight.offer the offer row falls back to payTo/network/price");
assert.equal(legacyPass.offer?.payTo, PAYEE);
assert.equal(`${nextSteps(legacyPass, "17:18:30 UTC", true)[0].title}: ${nextSteps(legacyPass, "17:18:30 UTC", true)[0].body}`
  .replace(": Use", ": use"), NEXT_IF_YOU_PAY);
assert.match(nextSteps(legacyPass, "17:18:30 UTC", true)[1].body, /0\.005 USDC on Arc/, "the history price comes from the response");
assert.match(nextSteps(legacyPass, "17:18:30 UTC", true)[2].body, /expired at 17:18:30 UTC/);

// Legacy BLOCK: the tripped code from blocking[], the others not reported.
const legacyBlock = asReadout(readVerdictView(200, legacyBody({
  result: "block",
  blocking: [{ code: "over_budget", detail: OVER_BUDGET_DETAIL, meta: { priceUsdc: 0.1, budgetUsdc: 0.01 } }],
  notes: NOTES,
})));
assert.equal(legacyBlock.result, "block");
assert.deepEqual(legacyBlock.summary, { total: 8, tripped: 1, clear: 0, notReported: 7 });
assert.equal(statuses(legacyBlock).over_budget, "tripped");
assert.equal(statuses(legacyBlock).endpoint_unreachable, "not_reported", "on block, legacy codes are not claimed clear");
assert.equal(legacyBlock.budgetUsdc, 0.01, "the budget the API compared with comes from the blocking meta");
assert.equal(headline(legacyBlock), "Do not pay.");
assert.equal(tallyLine(legacyBlock), "1 / 8 block conditions tripped");
assert.equal(measurementRows(legacyBlock, 1).find((row) => row.key === "price")?.result, "✕ over budget");
assert(verdictSentences(legacyBlock).includes(TRIPPED_SENTENCE.over_budget));
assert(!nextSteps(legacyBlock, null, false)[0].title.includes("If you decide to pay"), "a BLOCK never says how to pay");

// The policy label, the grant flag and the prose never change the answer.
assert.equal(asReadout(readVerdictView(200, legacyBody({ result: "pass", blocking: [], notes: [] },
  { decision: "DENY", granted: false, explanation: "Do not proceed." }))).result, "pass");
assert.equal(asReadout(readVerdictView(200, legacyBody({ result: "block", blocking: [], notes: [] },
  { decision: "ALLOW", granted: true }))).result, "block");

// Contract PASS: statuses copied exactly, N = checks.length = 9.
const contractPassBody = legacyBody({
  result: "pass", blocking: [], notes: [NOTES[1], { code: "no_saved_check", detail: "No saved Veyra check of this endpoint has a live payee to compare with." }],
  checks: contractChecks(clear("over_budget", { measured: "0.100000", reference: { source: "caller_budget", value: "1.000000" } })),
  summary: { total: 9, tripped: 0, clear: 8, notReported: 1 },
  offer: OFFER, meaning: MEANING, evaluatedAt: "2026-11-30T17:13:30.000Z",
});
const contractPass = asReadout(readVerdictView(200, contractPassBody));
assert.equal(contractPass.checksSource, "api");
assert.deepEqual(contractPass.checks.map((check) => check.code), [...CONTRACT_BLOCKING_CODES]);
assert.deepEqual(contractPass.checks.map((check) => check.status),
  (contractPassBody.preflight.checks as Array<{ status: string }>).map((check) => check.status));
assert.deepEqual(contractPass.summary, { total: 9, tripped: 0, clear: 8, notReported: 1 });
assert.equal(tallyLine(contractPass), "0 / 9 block conditions tripped");
assert.equal(evaluatedLine(contractPass), "Evaluated 8 / 9 · 1 not reported");
assert.equal(contractPass.checks.at(-1)?.reason, "no_saved_check");
assert.equal(contractPass.budgetUsdc, 1, "the caller_budget reference is the budget shown");
assert.equal(contractPass.offer?.source, "preflight");
assert.equal(contractPass.offer?.priceUsdc, 0.1, "amountAtomic is read in 6-decimal USDC");
assert.equal(contractPass.meaning, MEANING);
assert.equal(payeeStatus(contractPass), "same", "same only when a clear check carries a reference");
const contractPayee = measurementRows(contractPass, null).find((row) => row.key === "payee");
assert.equal(contractPayee?.result, "✓ same");
assert.equal(contractPayee?.comparedSub, "Catalogue payee: same · Last saved check: no saved check to compare with");
assert.match(measurementRows(contractPass, null).find((row) => row.key === "network")?.measuredSub ?? "", /1 Arc Mainnet offer/);
// multiple_arc_offers counts every Arc Mainnet offer, any asset or scheme, so the row does not say USDC there.
assert.equal(measurementRows(contractPass, null).find((row) => row.key === "network")?.compared, "One Arc Mainnet offer");
assert(!/Arc USDC offer/.test(measurementRows(contractPass, null).find((row) => row.key === "network")?.measuredSub ?? ""));
assert(verdictSentences(contractPass).some((line) => line.includes("matches the catalogue listing")));

// A clear payee check without a reference does not say "same".
const noRefBody = structuredClone(contractPassBody);
(noRefBody.preflight.checks as Array<Record<string, unknown>>)[7] = clear("payto_differs_from_catalog", { measured: PAYEE });
assert.equal(payeeStatus(asReadout(readVerdictView(200, noRefBody))), "not_reported");

// N follows the response, never a constant: a tenth condition shows as the tenth cell.
const tenBody = structuredClone(contractPassBody);
(tenBody.preflight.checks as Array<Record<string, unknown>>).push({ code: "future_condition", status: "weird" });
const ten = asReadout(readVerdictView(200, tenBody));
assert.equal(ten.summary.total, 10);
assert.equal(ten.checks[9].status, "not_reported", "an unknown status is never shown as clear");
assert.equal(tallyLine(ten), "0 / 10 block conditions tripped");

// Contract BLOCK (budget 0.01).
const contractBlock = asReadout(readVerdictView(200, legacyBody({
  result: "block",
  blocking: [{ code: "over_budget", detail: OVER_BUDGET_DETAIL, meta: { priceUsdc: 0.1, budgetUsdc: 0.01 } }],
  notes: [],
  checks: contractChecks({ code: "over_budget", status: "tripped", measured: "0.100000",
    reference: { source: "caller_budget", value: "0.010000" }, detail: OVER_BUDGET_DETAIL }),
  summary: { total: 9, tripped: 1, clear: 7, notReported: 1 },
  offer: OFFER, meaning: MEANING, evaluatedAt: "2026-11-30T17:13:30.000Z",
})));
assert.equal(contractBlock.result, "block");
assert.deepEqual(contractBlock.summary, { total: 9, tripped: 1, clear: 7, notReported: 1 });
assert.equal(contractBlock.budgetUsdc, 0.01);
assert.equal(headline(contractBlock), "Do not pay.");

// A "pass" that lists a blocking signal reads as block, and a blocking code
// missing from the checks is still shown, tripped.
const contradictory = asReadout(readVerdictView(200, legacyBody({
  result: "pass", blocking: [{ code: "multiple_arc_offers", detail: "Two Arc offers." }], notes: [],
})));
assert.equal(contradictory.result, "block");
assert.equal(statuses(contradictory).multiple_arc_offers, "tripped");
assert.equal(contradictory.summary.total, 9);

// 422 refusal with preflight: the same BLOCK readout, no offer row.
const refusalBody = {
  error: { code: "arc_mainnet_not_offered", message: "The endpoint offered no usable Arc mainnet USDC option in its live x402 challenge." },
  resource: "https://agent.atinamos.co.uk/agent/json-repair",
  method: "POST",
  preflight: {
    result: "block",
    blocking: [{ code: "arc_mainnet_usdc_missing", detail: "No valid Arc mainnet (eip155:5042) USDC payment option is present.", meta: { network: null } }],
    notes: [],
    checks: [
      clear("endpoint_unreachable"), clear("no_402_response", { measured: 402 }), clear("challenge_unparseable"),
      { code: "critical_failure", status: "not_reported", reason: "precondition_failed" },
      { code: "arc_mainnet_usdc_missing", status: "tripped", detail: "No valid Arc mainnet (eip155:5042) USDC payment option is present." },
      ...["multiple_arc_offers", "over_budget", "payto_differs_from_catalog", "payto_differs_from_last_check"]
        .map((code) => ({ code, status: "not_reported", reason: "precondition_failed" })),
    ],
    summary: { total: 9, tripped: 1, clear: 3, notReported: 5 },
    offer: null,
    meaning: MEANING,
    evaluatedAt: "2026-11-30T17:20:00.000Z",
  },
};
const refusal = asReadout(readVerdictView(422, refusalBody));
assert.equal(refusal.kind, "refusal");
assert.equal(refusal.result, "block");
assert.equal(refusal.offer, null, "a refusal has no offer row");
assert.deepEqual(refusal.refusal, { code: "arc_mainnet_not_offered", message: refusalBody.error.message });
assert.deepEqual(refusal.summary, { total: 9, tripped: 1, clear: 3, notReported: 5 });
assert.equal(refusal.method, "POST");
assert.equal(refusal.evaluatedAt, "2026-11-30T17:20:00.000Z");
assert.equal(headline(refusal), "Do not pay.");
assert(verdictSentences(refusal).includes(TRIPPED_SENTENCE.arc_mainnet_usdc_missing));
// Order-free: a refusal can trip a later condition and leave an earlier one unmeasured (critical_failure here).
assert.equal(reasonLabel("precondition_failed"), "the check stopped at another condition");
assert.equal(REASON_DETAIL.precondition_failed, "Another condition tripped, so this one was not measured.");
assert(verdictSentences(refusal).includes("Veyra answered HTTP 422 with arc_mainnet_not_offered; conditions marked not reported were not measured."));
for (const line of [...verdictSentences(refusal), ...Object.values(REASON_LABEL), ...Object.values(REASON_DETAIL)]) {
  assert(!/\b(earlier|after the first)\b/i.test(line), `no order is claimed: ${line}`);
}
// The method row of a refusal: under Auto the other method may have been tried too.
const refusalMethod = (requested: "" | "GET" | "POST" | null) => measurementRows(refusal, 1, requested).find((row) => row.key === "method");
assert.equal(refusalMethod("")?.compared, "Method named in the refusal");
assert.equal(refusalMethod("")?.comparedSub, "Auto may have tried both GET and POST");
assert.equal(refusalMethod("POST")?.comparedSub, null);
assert.equal(measurementRows(contractPass, 1, "").find((row) => row.key === "method")?.compared, "Method used for the probe");
assert.equal(measurementRows(refusal, 1).find((row) => row.key === "payee")?.measured, "—");
assert.equal(measurementRows(refusal, 1).find((row) => row.key === "price")?.measured, "—", "a refusal has no price");
assert.equal(measurementRows(refusal, 1).find((row) => row.key === "reachability")?.measured, "HTTP 402");
// A refusal is never a pass, whatever its preflight claims.
const oddRefusal = structuredClone(refusalBody);
oddRefusal.preflight.result = "pass";
assert.equal(asReadout(readVerdictView(502, oddRefusal)).result, "block");

// No preflight → no answer, never a verdict.
const unavailable = asNoAnswer(readVerdictView(503, { error: { code: "unavailable", message: "Down." } }));
assert.equal(unavailable.advice, "unavailable");
assert.equal(noAnswerCopy(unavailable, 5, RESOURCE).advice, "Veyra could not check this endpoint. That is not a pass.");
assert.equal(noAnswerCopy(unavailable, 5, RESOURCE).headline, NO_ANSWER_HEADLINE);
assert.equal(asNoAnswer(readVerdictView(400, { error: { code: "budget_invalid" } })).advice, "fix_input");
assert.equal(asNoAnswer(readVerdictView(429, { error: { code: "rate_limited" } })).advice, "retry_later");
assert.equal(asNoAnswer(readVerdictView(0, null)).advice, "unavailable", "a network error or non-JSON body is no answer");
assert.equal(asNoAnswer(readVerdictView(403, null)).advice, "no_result", "a checkpoint page is no answer");
const oldRefusal = asNoAnswer(readVerdictView(422, { error: { code: "no_payable_challenge", message: "…" } }));
assert.equal(oldRefusal.advice, "no_result", "an older 422 without preflight is not rendered as a verdict");
assert.match(noAnswerCopy(oldRefusal, 5, RESOURCE).advice, /not a pass/);
const bare = asNoAnswer(readVerdictView(200, { decision: "ALLOW", granted: true, explanation: "ok" }));
assert.equal(bare.advice, "no_result", "a 2xx without preflight.result is never a pass");
assert.equal(readVerdictView(200, legacyBody({ result: "maybe", blocking: [] })).kind, "no_answer");
assert.equal(noPayableChallengeAdvice(""), "Auto-detect tried both GET and POST.");
assert.match(noPayableChallengeAdvice("GET"), /Only GET was tried/);

// A quote of zero on the empty probe is said as such, not as a price.
const perRequest = asReadout(readVerdictView(200, legacyBody({ result: "pass", blocking: [], notes: [] },
  { priceUsdc: 0, alerts: [{ code: "price_not_quoted", severity: "info", detail: "Price is quoted per request." }] })));
assert.equal(perRequest.priceQuoted, false);
assert.equal(measurementRows(perRequest, 1).find((row) => row.key === "price")?.measured, "quoted per request");

/* ── Readout copy rules ── */
const readoutStrings: string[] = [
  ...Object.values(HEADLINE), NO_ANSWER_HEADLINE, ...PASS_DOES_NOT_MEAN, NEXT_IF_YOU_PAY,
  ...Object.values(CONDITION_SENTENCE), ...Object.values(TRIPPED_SENTENCE), ...Object.values(REASON_LABEL),
  ...Object.values(LEGEND),
  MEASURING_LINE, METHOD_AUTO_LABEL, methodHint(""), methodHint("GET"), methodHint("POST"),
  EMPTY_URL_PROMPT, EMPTY_URL_USE_EXAMPLE, observationsLine(17, "30 Nov 2026 17:13:30 UTC"), observationsLine(null, null),
  GUARD_OLD_VERSION_WARNING, HOME_LEDE,
  ...INTEGRATION_SNIPPETS.flatMap((entry) => [entry.title, entry.body, entry.note ?? "", entry.code]),
];
for (const view of [legacyPass, legacyBlock, contractPass, contractBlock, contradictory, refusal, perRequest]) {
  readoutStrings.push(headline(view), tallyLine(view), evaluatedLine(view), ...verdictSentences(view), payeeSentence(view));
  for (const row of measurementRows(view, 1)) readoutStrings.push(row.field, row.measured, row.compared, row.result,
    row.measuredSub ?? "", row.comparedSub ?? "");
  for (const step of [...nextSteps(view, "17:18:30 UTC", true), ...nextSteps(view, null, false)]) {
    readoutStrings.push(step.title, step.body);
  }
}
for (const view of [unavailable, oldRefusal, bare, asNoAnswer(readVerdictView(400, { error: { code: "resource_credentials_unsupported" } }))]) {
  const copy = noAnswerCopy(view, 5, RESOURCE);
  readoutStrings.push(copy.headline, copy.message, copy.advice);
}
for (const code of ["resource_required", "resource_scheme_unsupported", "resource_credentials_unsupported", "method_unsupported",
  "arc_mainnet_not_offered", "no_payable_challenge", "endpoint_unreachable", "arc_quote_unavailable", "budget_invalid", "rate_limited", null]) {
  readoutStrings.push(friendlyVerdictError(code, null, 5, RESOURCE));
}
for (const text of readoutStrings) {
  assert(!/\b(verified|safe|guaranteed|trusted)\b/i.test(text), `readout copy says: ${text}`);
  assert(!/\bVeyra (would|will) pay\b/i.test(text), `readout copy says Veyra pays: ${text}`);
}
assert(PASS_DOES_NOT_MEAN.some((line) => line.includes("not an endorsement")));
assert(PASS_DOES_NOT_MEAN.some((line) => line.includes("Delivery after payment is not tested")));
assert(NEXT_IF_YOU_PAY.includes("Veyra never pays and never holds funds"));

// The readout never reads the policy fields, and never hard-codes N.
const checkerSource = read("components/home/endpoint-checker.tsx");
for (const file of [...filesUnder("components/instrument"), resolve(root, "components/home/endpoint-checker.tsx")]) {
  if (!/\.tsx?$/.test(file)) continue;
  const source = readFileSync(file, "utf8");
  assert(!/\b(decision|explanation|granted|maxExposureUsdc)\b/.test(source), `${relative(root, file)} reads a policy field`);
  assert(!/\b[89] \/ |\/ [89]\b|of [89] tripped/.test(source), `${relative(root, file)} hard-codes the number of conditions`);
}
for (const file of [...filesUnder(GROUP), resolve(root, "components/home/endpoint-checker.tsx")]) {
  if (!/\.(tsx?|css)$/.test(file)) continue;
  const match = readFileSync(file, "utf8").match(FORBIDDEN);
  assert(!match, `${relative(root, file)} says "${match?.[0]}"`);
}

// The readout renders inside a client component: nothing it imports may pull
// in server-only modules (lib/erc8004 brings viem, identity.ts imports it).
const IMPORT_FREE_LIB = ["../../lib/brand.ts", "../../lib/x402/trust-api/preflight-schema.ts"];
for (const name of ["verdict-view.ts", "plain-language.ts", "format.ts", "readout-panel.tsx", "stamp.tsx", "fold.tsx",
  "breakable.tsx", "no-answer-panel.tsx", "block-strip.tsx", "code-block.tsx", "integration-tabs.tsx", "integration-snippets.ts"]) {
  const source = read(`components/instrument/${name}`);
  assert(!/from "(@\/lib|\.\/identity)/.test(source), `${name} imports a server module`);
  // Outside the folder they import only modules that have no imports of their
  // own (the brand and the API's published preflight schema), or types, which
  // are erased. That keeps the API's constants the single source without
  // pulling server code into the client bundle.
  for (const match of source.matchAll(/^import (type )?[^;]*? from "(\.\.\/[^"]+)";/gm)) {
    if (match[1]) continue;
    assert(IMPORT_FREE_LIB.includes(match[2]), `${name} imports ${match[2]}, which is not an import-free module`);
  }
}
for (const lib of IMPORT_FREE_LIB) {
  assert(!/^import /m.test(read(lib.replace("../../", ""))), `${lib} must stay free of imports`);
}

/* ── Check form ── */
assert(checkerSource.includes("readVerdictView(status, body)"), "every response goes through readVerdictView");
assert(!checkerSource.includes("DECISION_LABELS") && !checkerSource.includes("EndpointVerdictCard"));
assert(checkerSource.includes('"/api/x402/v1/verdict"') && checkerSource.includes('"X-Veyra-Source": "web"'));
// Auto-detect is the default (the first option, empty value). Its label fits a
// half-width cell on a phone; the hint under the select says what it does.
assert(checkerSource.includes('<option value="">{METHOD_AUTO_LABEL}</option>'), "method auto-detect is the default");
assert.equal(METHOD_AUTO_LABEL, "Auto");
assert.equal(methodHint(""), "GET/POST as needed", "Auto tries the other method only when needed");
assert.equal(methodHint("GET"), "GET only");
assert(checkerSource.includes("aria-describedby={methodHintId}"), "the method hint describes the select");
assert(checkerSource.includes("parsed.username || parsed.password"), "URL credentials never leave the browser");
// An error is announced on the field it is about, which takes focus.
assert(checkerSource.includes("aria-invalid={urlInvalid ? true : undefined}"), "the URL field is invalid only for a URL error");
assert(checkerSource.includes("aria-invalid={budgetInvalid ? true : undefined}")
  && checkerSource.includes("aria-describedby={budgetInvalid ? `${hintId} ${errorId}` : hintId}"), "a budget error marks and describes the budget field");
assert(checkerSource.includes('setErrorField("budget");\n        budgetRef.current?.focus();'), "a budget error focuses the budget field");
assert(checkerSource.includes("<ReadoutPanel") && checkerSource.includes("<NoAnswerPanel"));
assert(!existsSync(resolve(root, "components/home/connect-agent.tsx")), "the snippets moved to integration-snippets.ts");

const readoutSource = read("components/instrument/readout-panel.tsx");
assert(/isExample \? <span className="ins-tag">Expired<\/span>/.test(readoutSource), "an example readout is tagged EXPIRED");
assert(readoutSource.includes("<PassDoesNotMean />"), "the fixed 'What PASS does not mean' box is part of every readout");
assert(read("components/instrument/fold.tsx").includes('className="ins-fold" open'), "folds start open without JavaScript");
assert(read("components/instrument/use-fold-below-760.ts").includes('"(max-width: 759px)"'), "folds close on phones");
const homePage = read(`${GROUP}/page.tsx`);
assert(homePage.includes("<IntegrationTabs") && homePage.includes("<EndpointChecker") && homePage.includes("<CheckReadoutSlot"),
  "the home hero has the check form with the integration tabs beside it, and a readout slot");

/* ── Integration snippets ── */
const registration = read("lib/erc8004/veyra-registration.ts");
assert(registration.includes(`VEYRA_ORIGIN = "${SNIPPET_ORIGIN}"`), "the snippets use the production origin");
assert.deepEqual(INTEGRATION_SNIPPETS.map((snippet) => snippet.tab), ["MCP", "npm guard", "REST"]);
const snippet = (id: string) => INTEGRATION_SNIPPETS.find((entry) => entry.id === id)!.code;
assert.match(snippet("mcp"), /^claude mcp add --transport http veyra-trust \\\n {2}https:\/\/\S+\/api\/mcp$/);
assert(snippet("npm").includes("const guardedFetch = createGuardedFetch(") && snippet("npm").includes('from "veyra-trust-guard"'));
assert(!INTEGRATION_SNIPPETS.some((entry) => /sec-gpc/i.test(entry.code)), "the public curl omits Sec-GPC");
const curlLines = snippet("rest").split("\n");
assert(curlLines.slice(0, -1).every((line) => line.endsWith(" \\")), "curl breaks only at argument boundaries");
assert(!/lucide-react/.test(read("components/instrument/integration-tabs.tsx")));

/* ── Readout and form targets ── */
for (const selector of [".ins-copy {", ".ins-tab {", ".ins-fold > summary {", ".ins-try-btn {"]) {
  assert(/min-height: (4[4-9]|[5-9]\d)px/.test(block(selector)), `${selector} must be at least 44px tall`);
}
assert(/min-height: 70px/.test(block(".ins-f {")), "form fields are 70px label cells");
assert(/border-bottom: 1px solid var\(--field\)/.test(block(".ins-f {")), "fields have the 3:1 bottom boundary");
assert(/white-space: pre/.test(block(".ins-code pre {")) && /overflow-x: auto/.test(block(".ins-code pre {")),
  "code scrolls instead of wrapping mid-token");
assert(/repeating-linear-gradient/.test(block(".ins-c-not_reported {")), "not reported cells are hatched");

console.log("[instrument-ui-test] passed: readout state mapping (legacy, contract, refusal, no answer), headlines, copy rules, check form, integration tabs");

/* ── The real preflight, read through the UI reader ──
   After the merge with the safety track the API builds preflight.checks. The
   reader takes its code and reason lists and the meaning sentence from the
   API's published schema (an import-free module), pinned here to the engine's
   own exports, and real builder output is fed through readVerdictView. */
assert.equal(CONTRACT_BLOCKING_CODES, PUBLISHED_PREFLIGHT_CODES, "the reader uses the API's code list itself, not a copy");
assert.equal(NOT_REPORTED_REASONS, PUBLISHED_NOT_REPORTED_REASONS, "the reader uses the API's reason list itself, not a copy");
assert.equal(PREFLIGHT_MEANING, PREFLIGHT_MEANING_SENTENCE, "the readout uses the API's meaning sentence itself, not a copy");
assert.deepEqual([...CONTRACT_BLOCKING_CODES], [...PREFLIGHT_BLOCKING_CODES], "the UI's condition list is the API's, in order");
assert.equal(PREFLIGHT_MEANING, PREFLIGHT_PASS_DISCLAIMER, "the UI says what pass means in the API's words");
// Words for every code, reason, note, status and source the API publishes, and none it does not.
assert.deepEqual(Object.keys(CONDITION_SENTENCE).sort(), [...PUBLISHED_PREFLIGHT_CODES].sort());
assert.deepEqual(Object.keys(TRIPPED_SENTENCE).sort(), [...PUBLISHED_PREFLIGHT_CODES].sort());
assert.deepEqual(Object.keys(REASON_DETAIL).sort(), [...PUBLISHED_NOT_REPORTED_REASONS].sort());
assert.deepEqual(Object.keys(REASON_LABEL).filter((key) => key !== LEGACY_NOT_REPORTED).sort(), [...PUBLISHED_NOT_REPORTED_REASONS].sort());
assert.deepEqual(Object.keys(NOTE_DETAIL).sort(), [...PUBLISHED_PREFLIGHT_NOTE_CODES].sort());
assert.deepEqual(Object.keys(STATUS_DETAIL), [...PREFLIGHT_CHECK_SCHEMA.properties.status.enum]);
assert.deepEqual(Object.keys(SOURCE_DETAIL).sort(), [...PUBLISHED_REFERENCE_SOURCES].sort());
assert.match(SOURCE_DETAIL.x402_endpoint_observations, /No longer produced/, "the retired source is said to be retired");
for (const source of PUBLISHED_REFERENCE_SOURCES) assert.notEqual(referenceSourceLabel(source), source.replaceAll("_", " "), `${source} has a label`);

const LIVE = "0x" + "1f3a".repeat(10);
const OTHER = "0x" + "9c20".repeat(10);
const AT = "2026-11-30T17:13:30.000Z";
const realInput = (over: Partial<BuildPreflightInput> = {}): BuildPreflightInput => ({
  probe: { reachable: true, respondedWith402: true, challengeParseable: true, criticalFailure: null, failedChecks: [],
    httpStatus: 402, latencyMs: 265, integrityScore: 75 },
  network: "eip155:5042",
  livePayTo: LIVE,
  priceUsdc: 0.1,
  priceUnknown: false,
  budgetUsdc: 1,
  references: {
    catalog: { status: "found", payTo: LIVE, observedAt: "2026-11-30T12:00:04Z", source: "arc_offer_index" },
    lastCheck: { status: "absent", source: "arc_offer_checks" },
  },
  arcOffers: [{ payTo: LIVE, amountAtomic: "100000" }],
  offer: { scheme: "exact", network: "eip155:5042", asset: ARC_USDC, payTo: LIVE, amountAtomic: "100000", maxTimeoutSeconds: 60 },
  evaluatedAt: AT,
  reasons: [],
  statisticalEvidenceAvailable: true,
  ...over,
});
const verdictBody = (preflight: unknown) => ({
  resource: RESOURCE, method: "POST", payTo: LIVE, network: "eip155:5042", priceUsdc: 0.1,
  issuedAt: AT, expiresAt: "2026-11-30T17:18:30.000Z", signed: false, preflight,
});

type RealPreflight = ReturnType<typeof buildVerdictPreflight>;
function assertReadsReal(status: number, body: Record<string, unknown>, preflight: RealPreflight, label: string) {
  const view = asReadout(readVerdictView(status, { ...body, preflight }));
  assert.equal(view.checksSource, "api", `${label}: checks come from the API`);
  assert.equal(view.result, preflight.result, `${label}: result is preflight.result`);
  assert.equal(view.checks.length, preflight.checks.length, `${label}: N = checks.length`);
  assert.deepEqual(view.checks.map((check) => [check.code, check.status, check.reason]),
    preflight.checks.map((check) => [check.code, check.status, check.status === "not_reported" ? check.reason : null]),
    `${label}: statuses and reasons copied exactly`);
  assert.deepEqual(view.summary, preflight.summary, `${label}: the tally is the API's summary`);
  for (const check of preflight.checks) {
    assert(CONDITION_SENTENCE[check.code] && TRIPPED_SENTENCE[check.code], `${label}: ${check.code} has plain words`);
    if (check.reason) {
      assert((NOT_REPORTED_REASONS as readonly string[]).includes(check.reason), `${label}: reason ${check.reason} is known`);
      assert(REASON_LABEL[check.reason], `${label}: reason ${check.reason} has a label`);
    }
  }
  return view;
}

const realPass = buildVerdictPreflight(realInput());
assert.equal(realPass.result, "pass");
const realPassView = assertReadsReal(200, verdictBody(realPass), realPass, "real pass");
assert.equal(realPassView.offer?.source, "preflight", "the offer row reads preflight.offer");
assert.equal(realPassView.offer?.payTo, LIVE);
assert.equal(realPassView.meaning, PREFLIGHT_PASS_DISCLAIMER);
assert.equal(payeeStatus(realPassView), "same", "a catalogue comparison that ran says same");
assert.equal(headline(realPassView), HEADLINE.pass);

const realBudget = buildVerdictPreflight(realInput({ budgetUsdc: 0.01 }));
const realBudgetView = assertReadsReal(200, verdictBody(realBudget), realBudget, "real over budget");
assert.equal(realBudgetView.result, "block");
assert.equal(realBudgetView.budgetUsdc, 0.01, "the budget is read from the over_budget reference");
assert.equal(headline(realBudgetView), HEADLINE.block);

const realTwoOffers = buildVerdictPreflight(realInput({ arcOffers: [{ payTo: LIVE, amountAtomic: "100000" }, { payTo: OTHER, amountAtomic: "200000" }] }));
const realTwoView = assertReadsReal(200, verdictBody(realTwoOffers), realTwoOffers, "real multiple Arc offers");
assert(realTwoView.checks.some((check) => check.code === "multiple_arc_offers" && check.status === "tripped"));

const realMismatch = buildVerdictPreflight(realInput({ references: {
  catalog: { status: "found", payTo: OTHER, source: "arc_offer_index" },
  lastCheck: { status: "error", source: "arc_offer_checks" },
} }));
const realMismatchView = assertReadsReal(200, verdictBody(realMismatch), realMismatch, "real payee mismatch");
assert.equal(payeeStatus(realMismatchView), "differs");

const realPerRequest = buildVerdictPreflight(realInput({ priceUsdc: 0, priceUnknown: true, references: {
  catalog: { status: "absent", source: "arc_offer_index" }, lastCheck: { status: "absent", source: "arc_offer_checks" },
} }));
const realPerRequestView = assertReadsReal(200, verdictBody(realPerRequest), realPerRequest, "real per-request price");
assert.equal(realPerRequestView.priceQuoted, false, "a zero quote is said as per-request pricing");
assert.equal(payeeStatus(realPerRequestView), "not_reported");

const realTestnet = buildVerdictPreflight(realInput({ scope: "testnet_clearance", network: "eip155:5042002", arcOffers: [], offer: null }));
assertReadsReal(200, verdictBody(realTestnet), realTestnet, "real testnet clearance");

for (const stage of ["unreachable", "no_402", "unparseable", "no_arc_offer"] as const) {
  const preflight = buildRefusalPreflight({ stage, evaluatedAt: AT, httpStatus: stage === "no_402" ? 200 : null });
  const status = stage === "unreachable" ? 502 : 422;
  const code = stage === "unreachable" ? "endpoint_unreachable" : stage === "no_arc_offer" ? "arc_mainnet_not_offered" : "no_payable_challenge";
  const view = assertReadsReal(status, { error: { code, message: "…" }, resource: RESOURCE, method: "POST" }, preflight, `refusal ${stage}`);
  assert.equal(view.kind, "refusal");
  assert.equal(view.result, "block");
  assert.equal(view.offer, null, "a refusal shows no offer row");
  assert.equal(view.refusal?.code, code);
}

/* ── Pages that read a verdict go through the reader ── */
const liveVerdictSource = read(`${GROUP}/check/[resourceKey]/live-verdict.tsx`);
assert(liveVerdictSource.includes("readVerdictView(status, body)") && liveVerdictSource.includes("<ReadoutPanel"),
  "the listing page's live check renders the same readout");
assert(!/\b(decision|explanation|granted|maxExposureUsdc)\b/.test(liveVerdictSource), "the listing page never reads a policy field");
assert(!/\b(decision|explanation|granted)\b/.test(read("components/check/circle-allowlist-card.tsx")));
assert(read("components/check/circle-allowlist-card.tsx").includes("policy.warning"), "the allowlist card shows the scope warning");
assert(CIRCLE_ALLOWLIST_SCOPE_WARNING.includes("not a guarantee of who your x402 client pays"));
assert(!/whitespace-pre-wrap|break-all/.test(read("components/check/circle-allowlist-card.tsx")), "the command scrolls instead of breaking");

/* ── /state honesty, /developers ── */
const statePage = read(`${GROUP}/state/page.tsx`);
assert(!/recalculated deterministically|can be recalculated/i.test(statePage), "/state never promises a recomputation");
assert(statePage.includes("cannot be recomputed from the tables later"));
assert(statePage.includes("Live, recomputed every 10 minutes") && statePage.includes("Snapshot "), "/state labels live and stored figures");
assert(statePage.includes("Colophon") && statePage.includes("A host is not an operator"));
assert(statePage.includes("Breakdown not reported"), "/state says when the payee-pair breakdown is missing");
const developersPage = read(`${GROUP}/developers/page.tsx`);
assert(developersPage.includes("CONTRACT_BLOCKING_CODES.map") && developersPage.includes("NOT_REPORTED_REASONS.map"),
  "the field reference lists codes and reasons from the reader's constants");
assert(developersPage.includes("PREFLIGHT_MEANING"));
assert(read("app/sitemap.ts").includes('"/developers"'), "/developers is in the sitemap");
assert(!read("app/nova/page.tsx").includes("BRAND_TITLE"), "the Nova title no longer doubles the brand");

console.log("[instrument-ui-test] passed: real preflight builder output read through the UI (pass, block, multiple offers, payee, per-request, testnet, refusals), listing readout, /state honesty, /developers");

/* ── Round-2 review fixes: copy, outline, targets, form ── */
const UI_COPY_FILES = [
  ...filesUnder(GROUP), ...filesUnder("components/instrument"), ...filesUnder("components/home"),
  ...filesUnder("components/check"), resolve(root, "lib/home-metadata.ts"),
].filter((file) => /\.tsx?$/.test(file) && !file.includes(`${join("components", "instrument", "fixtures")}`));

// The guard copy names the release that has the filtered 402 (copy#0): the
// install line is pinned to it, so it cannot resolve 0.1.0, and 0.1.0 is
// named as unsafe wherever the guard is offered.
assert.equal(GUARD_MIN_VERSION, "0.2.0");
assert.equal(GUARD_INSTALL, "npm install veyra-trust-guard@^0.2.0");
assert.equal(snippet("npm").split("\n")[0], "// npm install veyra-trust-guard@^0.2.0", "the npm snippet installs a pinned guard");
const npmSnippet = INTEGRATION_SNIPPETS.find((entry) => entry.id === "npm")!;
assert(npmSnippet.note?.includes("From version 0.2.0"), "the home npm tab says from which version");
assert(npmSnippet.note?.includes(GUARD_OLD_VERSION_WARNING), "the home npm tab warns about 0.1.0");
assert.match(GUARD_OLD_VERSION_WARNING, /^Do not use 0\.1\.0: it returns the seller’s 402 unfiltered and treats refusals as “Veyra unavailable”\.$/);
assert(developersPage.includes("From version {GUARD_MIN_VERSION}"), "/developers says from which version the 402 is filtered");
assert(developersPage.includes("Do not use 0.1.0") && developersPage.includes("402 unfiltered")
  && developersPage.includes("Veyra unavailable"), "/developers says 0.1.0 must not be used, and why");
assert(developersPage.includes("{GUARD_INSTALL}"), "/developers shows the pinned install line");
for (const file of UI_COPY_FILES) {
  const source = readFileSync(file, "utf8");
  assert(!/\b0\.1\.1\b/.test(source), `${relative(root, file)} names guard 0.1.1, which is not the fixed release`);
  assert(!/npm install veyra-trust-guard(?!@\^0\.2\.0|@\^\$\{)/.test(source), `${relative(root, file)} offers an unpinned guard install`);
}

// No count of requests for a verdict (copy#1): it makes several unpaid
// requests, usually one to read the 402 and one scored probe, and Auto-detect
// may try both GET and POST. (An index check on /state is one request, and says so.)
for (const file of UI_COPY_FILES) {
  const source = readFileSync(file, "utf8");
  for (const phrase of [/one unpaid probe/i, /\b1 unpaid\b/i, /reads the (live )?(HTTP )?402( challenge)? once/i, /One request, no payment/i]) {
    assert(!phrase.test(source), `${relative(root, file)} counts the unpaid requests: ${phrase}`);
  }
}
assert(!/\bone\b|\bonce\b/i.test(HOME_LEDE), "the home lede does not count requests");
assert(HOME_LEDE.includes("when a record exists"), "the lede says the payee is compared only when a record exists (copy#4)");
assert(HOME_LEDE.includes("against your budget"), "the lede says the price is held against the caller's budget (copy#4)");
// On a phone the short lede keeps Run above the fold, and the full lede follows the form.
assert(!/\bone\b|\bonce\b/i.test(HOME_LEDE_SHORT) && !FORBIDDEN.test(HOME_LEDE_SHORT), "the phone lede counts nothing and endorses nothing");
assert(homePage.includes('<span className="ins-lede-short">{HOME_LEDE_SHORT}</span>')
  && homePage.includes('<p className="ins-lede ins-lede-aside">{HOME_LEDE}</p>'), "a phone shows the short lede and keeps the full one in the details");
assert(/\.ins-lede-short,\s*\.ins-lede-aside \{\s*display: none;/.test(css), "the phone-only copies are hidden on wide screens");
assert(MEASURING_LINE.includes("unpaid requests") && !/\bone\b/i.test(MEASURING_LINE));
assert(homePage.includes("<dt className=\"ins-label\">Probes</dt>") && homePage.includes("<dd>unpaid</dd>"), "spec cell: Probes, unpaid");
assert(homePage.includes("<b>Probe</b>Unpaid requests, no payment header."), "step 1 has no request count");
assert(homePage.includes("<b>Compare</b>Your budget; catalogue and saved checks when they exist."), "step 3 (copy#4)");
const listingPage = read(`${GROUP}/check/[resourceKey]/page.tsx`);
assert(listingPage.includes('meta="free · unpaid requests, no payment header · valid 5 min"'), "/check/<key> meta has no count");

// Payee sentences by source (copy#2).
assert.equal(payeeSentence(legacyPass), "This response does not report payee comparisons.");
assert(verdictSentences(legacyPass).includes("This response does not report payee comparisons."));
assert(!verdictSentences(legacyPass).some((line) => /comparison (ran|was made)/.test(line)),
  "a legacy response never claims a comparison ran or did not run");
assert.equal(payeeSentence(realPerRequestView),
  "No payee comparison was made on this check (no catalogue payee to compare with; no saved check to compare with).");
const onePayeeReason = structuredClone(contractPassBody);
(onePayeeReason.preflight.checks as Array<Record<string, unknown>>)[7] =
  { code: "payto_differs_from_catalog", status: "not_reported", reason: "reference_unavailable" };
assert.equal(payeeSentence(asReadout(readVerdictView(200, onePayeeReason))),
  "No payee comparison was made on this check (reference lookup failed; no saved check to compare with).");
const samePrecondition = asReadout(readVerdictView(200, legacyBody({
  result: "pass", blocking: [], notes: [],
  checks: contractChecks(clear("over_budget")).map((check) => check.code.startsWith("payto_")
    ? { code: check.code, status: "not_reported", reason: "precondition_failed" } : check),
})));
assert.equal(payeeSentence(samePrecondition), "No payee comparison was made on this check (the check stopped at another condition).",
  "one reason shared by both payee checks is said once");
assert.equal(payeeSentence(contractPass), "The payee matches the catalogue listing.");

// The payee data line states computed facts only (copy#3).
const stateFixture = readStateView({
  kind: "live", computedAt: "2026-11-30T21:21:00.000Z", windows: { checksDays: 30, listingsDays: 7 },
  overview: { checksInWindow: 2304 }, drift: { paytoChangedCount: 545,
    payeeChangePairs: [{ payees: [OTHER, LIVE], events: 539, endpoints: 120, hosts: 9, share: 539 / 545 }] },
});
const dataLine = payeeDataLine(stateFixture);
assert(dataLine, "a dominant pair gives a data line");
assert.equal(dataLine.text, "In the last 30 days, 545 of 2,304 unpaid checks (23.7%) saw a payee different from the catalogue; "
  + "539 of them (98.9%) involve the same two wallets (catalogue payee vs live payee) across 9 hosts.");
for (const file of ["components/instrument/state-view.ts", `${GROUP}/page.tsx`, `${GROUP}/state/page.tsx`]) {
  const source = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert(!/\brotat\w*|\balternating\b|\bone operator\b(?! can)/i.test(source), `${file} interprets the payee pairs beyond the data`);
}
const noHosts = readStateView({ windows: { checksDays: 30 }, overview: { checksInWindow: 10 },
  drift: { paytoChangedCount: 4, payeeChangePairs: [{ payees: [OTHER, LIVE], events: 3, hosts: null, share: null }] } });
assert.equal(payeeDataLine(noHosts)?.text,
  "In the last 30 days, 4 of 10 unpaid checks (40.0%) saw a payee different from the catalogue; 3 of them (75.0%) involve the same two wallets (catalogue payee vs live payee).",
  "without a host count the line says nothing about hosts");

// Labels and windows (copy#5, copy#6).
assert(snippet("npm").endsWith("// Your x402 client still signs, under your own rules."), "the npm snippet promises no review step");
assert(!/review and sign/i.test(snippet("npm")));
assert(homePage.includes("hostnames, not operators") && !homePage.includes("sellers by hostname"));
// The 402-challenge row counts the notes about what the challenge declares,
// not payee or price notes (those stay on the Notes fold).
const gapRow = (codes: string[]) => {
  const body = structuredClone(contractPassBody);
  body.preflight.notes = codes.map((code) => ({ code, detail: code }));
  return measurementRows(asReadout(readVerdictView(200, body)), 1).find((row) => row.key === "challenge")!;
};
assert.equal(gapRow(["no_saved_check"]).measuredSub, "integrity 75/100");
assert.equal(gapRow(["no_saved_check"]).linksNotes, false);
assert.equal(gapRow(["missing_output_schema", "no_saved_check", "price_not_quoted"]).measuredSub, "integrity 75/100 · 1 metadata gap, see notes");
assert.equal(gapRow(["missing_input_schema", "missing_output_schema", "provider_undocumented"]).measuredSub, "integrity 75/100 · 3 metadata gaps, see notes");
// "see notes" opens the fold it points to: below 760px the folds start closed.
assert(readoutSource.includes("<NotesLink notesId={notesId} />"));
const notesLink = read("components/instrument/notes-link.tsx");
assert(notesLink.includes("fold.open = true") && notesLink.includes('querySelector("summary")?.focus()'));

// The API counts at most the latest 200 stored observations plus the live
// probe, so the count is not "all time", and above 200 it is a floor.
assert.equal(observationsLine(17, "30 Nov 2026 17:13:30 UTC"), "17 observations on record · as of 30 Nov 2026 17:13:30 UTC");
assert.equal(observationsLine(1, null), "1 observation on record");
assert.equal(observationsLine(200, null), "200 observations on record");
assert.equal(observationsLine(201, "30 Nov 2026 17:13:30 UTC"), "200+ observations on record · as of 30 Nov 2026 17:13:30 UTC");
assert.equal(observationsLine(null, "30 Nov 2026 17:13:30 UTC"), "observations not reported · as of 30 Nov 2026 17:13:30 UTC");
assert.equal(String(OBSERVATIONS_COUNT_LIMIT), /export const ENDPOINT_HISTORY_LIMIT = (\d+);/.exec(read("lib/x402/trust-api/observations.ts"))?.[1],
  "the readout's cap is the API's history limit");
assert(!/all time/i.test(read("components/instrument/plain-language.ts")), "no count claims an all-time window");
assert.equal((readoutSource.match(/observationsLine\(/g) ?? []).length, 2, "the Evidence fold and its bar both give the window and time");

// Heading outline (ux#3): h1, then an h2 for the integrations and one above a live readout.
const tabsSource = read("components/instrument/integration-tabs.tsx");
assert(/<h2 id=\{headingId\} className="sr-only">\s*Use it from your agent\s*<\/h2>/.test(tabsSource), "the integration panel has a hidden h2");
assert(tabsSource.includes("aria-labelledby={headingId}") && tabsSource.includes("<h3>{snippet.title}</h3>"));
assert(checkerSource.includes('title="Your readout"') && checkerSource.includes('id="readout-heading"'),
  "a live readout sits under an h2 'Your readout'");
assert(homePage.includes('aria-labelledby="readout-heading"'), "the readout section is named by its heading");

// The phone order and the /#check landing (ux#1): the form follows the headline in the source.
const heroOrder = ["ins-hero-head", 'className="ins-hero-form" id="check"', "ins-hero-aside", "ins-hero-int"].map((marker) => homePage.indexOf(marker));
assert(heroOrder.every((position) => position > 0), "the hero has head, form, aside and integrations");
assert.deepEqual([...heroOrder].sort((a, b) => a - b), heroOrder, "source order: head, form (#check), aside, integrations");
assert(!homePage.includes('className="ins-hero" id="check"'), "/#check targets the form, not the hero");
assert(/grid-template-areas:\s*"head form"\s*"aside int"/.test(block(".ins-hero {")), "wide screens place the columns by area");
assert(/scroll-margin-top: 16px/.test(block(".ins-hero-form {")));

// Focus ring on the faceplate (ux#0): ink on ink would vanish.
assert(/\[data-surface="instrument"\] :is\(\.ins-strip, \.ins-footer, \.ins-ro-head\) :focus-visible\s*{\s*outline-color: var\(--face-ink\);/.test(css),
  "on the faceplate the ring takes --face-ink");

// 44 x 44 for every standalone target (ux#4); inline prose links are exempt by WCAG 2.5.8 and in the browser test.
for (const selector of [".ins-tap {", ".ins-links a {", ".ins-menu > summary {", ".ins-footer li a {"]) {
  assert(/min-width: (4[4-9]|[5-9]\d)px/.test(block(selector)), `${selector} must be at least 44px wide`);
}

// Landmarks and names (round 2): a skip link first, the status strip in an
// aside, scrollable code as a named region, unique region names, and <dl>
// groups that hold only <dt> and <dd>.
assert(groupLayout.indexOf('<a className="ins-skip" href="#content">') < groupLayout.indexOf("<StatusStrip"), "the skip link comes first");
assert(groupLayout.includes('<div className="ins-main" id="content">'), "the skip link targets the page content");
assert(strip.includes('<aside className="ins-strip" aria-label="Instrument status"') && !strip.includes('role="note"'), "the strip is an aside");
assert(read("components/instrument/code-block.tsx").includes('<pre tabIndex={0} role="region" aria-label={label}>'), "a named pre is a region");
assert(statePage.includes('aria-label="Colophon table"') && !statePage.includes('aria-label="Colophon"'), "/state names its colophon table apart from its section");
assert(listingPage.includes('aria-label="Saved unpaid checks table"'), "the listing names its table apart from its section");
assert(listingPage.includes('if (offer.state === "missing") return { title: "Listing not found"'), "a missing listing's 404 is titled as such");
for (const [name, source] of [["readout", readoutSource], ["home", homePage], ["state", statePage]] as const) {
  for (const group of source.match(/<dl className="ins-(?:tally|idx)">[\s\S]*?<\/dl>/g) ?? []) {
    assert(!/<\/dd>\s*<span/.test(group) && !/<\/dt>\s*<span/.test(group), `${name}: no loose span beside a dt or dd`);
  }
}

// The URL field starts empty and the placeholder reads as a hint (ux#5).
assert(checkerSource.includes('const [resource, setResource] = useState("");'), "the URL field is never prefilled");
assert(!/useState\(EXAMPLE_RESOURCE\)|defaultValue=\{EXAMPLE_RESOURCE\}/.test(checkerSource));
// It is text, so it keeps 4.5:1 (ink-3, not the 3:1 field colour), and it
// starts with "e.g." so it never reads as a value (round 2).
assert(/color: var\(--ink-3\)/.test(block(".ins-f input::placeholder {")), "the placeholder takes the 4.5:1 hint colour");
assert(checkerSource.includes("placeholder={`e.g. ${EXAMPLE_RESOURCE}`}") && checkerSource.includes("placeholder={`e.g. ${DEFAULT_BUDGET_USDC.toFixed(2)}`}"),
  "both placeholders read as examples");
assert(checkerSource.includes("{EMPTY_URL_PROMPT}") && checkerSource.includes("{EMPTY_URL_USE_EXAMPLE}"), "an empty submit offers the example");
const emptyBranch = checkerSource.slice(checkerSource.indexOf("if (!trimmed) {"), checkerSource.indexOf("const urlError"));
assert(emptyBranch.includes("setMissingUrl(true)") && emptyBranch.includes("return;") && !emptyBranch.includes("fetch("),
  "an empty submit sends nothing");
const fillExample = checkerSource.slice(checkerSource.indexOf("function fillExample()"), checkerSource.indexOf("async function onSubmit"));
assert(!/fetch\(|onSubmit|requestSubmit|\.submit\(/.test(fillExample), "the example only fills the field; it never runs a check");

// Reduced motion for the result scroll (ux#7).
const motion = read("components/instrument/motion.ts");
assert(motion.includes('"(prefers-reduced-motion: reduce)"') && motion.includes('? "auto" : "smooth"'));
for (const source of [checkerSource, liveVerdictSource]) {
  assert(source.includes("behavior: resultScrollBehavior()"), "the result scroll asks for reduced motion");
  assert(!/behavior: "smooth"/.test(source), "no unconditional smooth scroll");
}

// /check: a labelled method select that round-trips ?method= (ux#6) and is applied by the index query
// (regressions#3), a scroll hint, and a claim of filtering only when the query takes the method.
const indexPage = read(`${GROUP}/check/page.tsx`);
assert(/<label className="ins-f ins-search-method">\s*<span className="ins-label">Method<\/span>/.test(indexPage), "the method select is labelled");
assert(/<select name="method" defaultValue=\{method\}>\s*<option value="">All<\/option>\s*<option value="GET">GET<\/option>\s*<option value="POST">POST<\/option>/.test(indexPage));
assert(indexPage.includes("pageHref(term, page - 1, method)") && indexPage.includes("pageHref(term, page + 1, method)"),
  "the page links keep the method");
const indexQueryTakesMethod = indexPage.includes("listArcOfferIndex(page, term, { method: method || null })");
const indexClaimsMethod = /filtered by method|filter(ed|s)? (to|by) (GET|POST)|only (GET|POST) listings|\$\{method\} only|\$\{method\} listings/i
  .test(indexPage.replace(/\/\/.*$/gm, ""));
assert(indexQueryTakesMethod, "the method filter is applied server-side, through listArcOfferIndex's method option");
assert(!indexClaimsMethod || indexQueryTakesMethod, "the page claims a method filter only when the index query takes the method");
assert(indexClaimsMethod, "with the filter applied, the list says which method it holds");
assert(indexPage.includes('className="ins-label ins-scroll-hint" aria-hidden="true"'), "a scroll hint above the table");
assert(/display: block/.test(css.slice(css.indexOf("@media (max-width: 759px) {\n  .ins-scroll-hint"))), "the hint shows below 760px");

// The listing 404 points to the index search (regressions#4).
const notFound = read(`${GROUP}/not-found.tsx`);
assert(/<form method="get" action="\/check" role="search"/.test(notFound) && notFound.includes('name="q"'), "the 404 offers the index search");

// Round-1 requests from the safety track, confirmed.
assert.equal(CIRCLE_ALLOWLIST_SCOPE_WARNING,
  "Once applied, this wallet can send USDC on Arc only to the listed addresses; every other Arc transfer is refused. "
  + "A recipient allowlist coexists with your spending limits. Circle's documentation does not say recipient rules cover "
  + "x402 signatures or Gateway nanopayments, so treat this as a limit on direct transfers, not a guarantee of who your x402 client pays.",
  "the allowlist scope warning is the shared text, word for word");
assert(/<p className="ins-allowlist-warning">[\s\S]*\{policy\.warning\}[\s\S]*<\/p>/.test(read("components/check/circle-allowlist-card.tsx")));
for (const file of [...filesUnder("app"), ...filesUnder("components")].filter((path) => /\.tsx?$/.test(path))) {
  assert(!readFileSync(file, "utf8").includes("Preflight: pass ("), `${relative(root, file)} still prints "Preflight: pass (…)"`);
}

console.log("[instrument-ui-test] passed: guard 0.2.0 copy, no request counts, payee wording by source, computed-only data line, outline, hero order, faceplate focus ring, 44px targets, empty URL field, reduced motion, /check method select, 404 search, safety requests");

/* ── Integration with the final safety branch: the /check index ── */

// /check reads the index's latestCheck; "—" only when there is no check, and a failed read is said as such.
assert(indexPage.includes("item.latestCheck") && !indexPage.includes("readLatestCheck"), "the Last result column reads latestCheck");
assert(indexPage.includes("latestCheckLabel(latest, index.latestChecksRead)"), "the cell knows when the checks were not read");
const checkFacts = { drift: [] as string[], arcChallenge: true, httpStatus: 402, errorCategory: "none" };
assert.equal(latestCheckLabel(null, true), "—", "no check: a dash");
assert.equal(latestCheckLabel(null, false), "not read", "a failed read is not shown as 'no check'");
assert.equal(latestCheckLabel(checkFacts, false), "not read");
assert.equal(latestCheckLabel(checkFacts, true), "Arc USDC 402 seen");
assert.equal(latestCheckLabel({ ...checkFacts, drift: ["price_changed", "payto_changed"] }, true), "differs: price changed, payto changed");
assert.equal(latestCheckLabel({ ...checkFacts, arcChallenge: false }, true), "402, no Arc USDC");
assert.equal(latestCheckLabel({ ...checkFacts, arcChallenge: false, httpStatus: 503 }, true), "HTTP 503");
assert.equal(latestCheckLabel({ ...checkFacts, arcChallenge: false, httpStatus: null, errorCategory: "timeout" }, true), "timed out");
assert.equal(latestCheckLabel({ ...checkFacts, arcChallenge: false, httpStatus: null, errorCategory: "network" }, true), "unreachable");
assert(!latestCheckLabel(checkFacts, true).includes("—"));
assert(indexPage.includes("The latest checks could not be read right now"), "a failed check read is announced above the table");

// The "List truncated" note: the 7-day read at its row cap, or page links at their end.
assert.equal(listTruncatedNote({ readCapped: false, pagesEnd: false, rowCap: 25_000, lastPage: 999 }), null);
assert.equal(listTruncatedNote({ readCapped: true, pagesEnd: false, rowCap: 25_000, lastPage: 999 }),
  "The 7-day index holds more listings than one read takes (25,000 rows), so the totals above are lower bounds. "
  + "Search by host or path, or pick a method, to narrow the list.");
assert.equal(listTruncatedNote({ readCapped: false, pagesEnd: true, rowCap: 25_000, lastPage: 999 }),
  "Page links stop at page 999. Search by host or path, or pick a method, to narrow the list.");
assert(indexPage.includes("<b>List truncated.</b> {truncatedNote}") && indexPage.includes("readCapped: sizeTruncated"),
  "the note is shown when the summary says truncated");
assert(indexPage.includes("countText(size.listings, sizeTruncated)"), "the index size is a lower bound when truncated");

// Counts said as lower bounds when the 7-day read stopped at its row cap.
assert.equal(countText(25_000, true), "at least 25,000");
assert.equal(countText(4955, false), "4,955");
const capped = readIndexView({ listings: 25_000, hosts: 900, checks7d: 25_000, arcChallengeChecks7d: 20_000, arcChallengeRate7d: 0.8,
  asOf: "2026-12-01T06:00:00.000Z", checkedEndpoints7d: 12_000, checkedHosts7d: 800, truncated: true });
assert.equal(capped?.truncated, true);
assert.equal(readIndexView({ listings: 1 })?.truncated, null, "an older summary does not say");

console.log("[instrument-ui-test] passed: /check on the safety index data (method applied by the query, latestCheck cell and a failed read, list truncated note, lower-bound counts)");

/* ── Lower bounds when a read is incomplete: home index gauges and /state ── */
assert.equal(coverageLine(capped!), "at least 25,000 checks covering at least 12,000 of at least 25,000 listings (the read stopped at the row cap, so no share is given)");
assert.equal(coverageLine({ ...capped!, truncated: false }), "25,000 checks covering 12,000 of 25,000 listings (48.0%)");
assert(homePage.includes('<CountGauge value={index.listings} lowerBound={indexFloor} sub="catalogued offers" />')
  && homePage.includes('<CountGauge value={index.checks7d} lowerBound={indexFloor} sub="probes, no payment" />'), "the home gauges show lower bounds");
assert(homePage.includes('<small className="ins-idx-floor">at least </small>'), "a capped gauge says at least");

// /state: since-prior counts are lower bounds from coverageFrom when older checks were deleted.
const sinceOf = (extra: Record<string, unknown>) => readSincePrior({ changes: { sincePriorSnapshot: {
  priorSnapshotMonth: "2026-11-01", payeeChangeEventsSincePrior: 3, priceChangeEventsSincePrior: 5, ...extra } } });
assert.equal(sincePriorIsLowerBound(sinceOf({ complete: false, coverageFrom: "2026-11-02T00:00:00.000Z" })), true);
assert.equal(sinceOf({ complete: false, coverageFrom: "2026-11-02T00:00:00.000Z" })?.coverageFrom, "2026-11-02T00:00:00.000Z");
assert.equal(sincePriorIsLowerBound(sinceOf({ complete: true, coverageFrom: "2026-10-29T00:00:00.000Z" })), false);
assert.equal(sincePriorIsLowerBound(sinceOf({})), false, "an older payload that does not say keeps the plain wording");
assert.equal(sinceOf({ complete: "no" })?.complete, null, "complete is read defensively");
assert.equal(readSincePrior({ changes: { sincePriorSnapshot: null } }), null);
assert(statePage.includes("(older checks were deleted)") && statePage.includes("countText(report.changes.sincePriorSnapshot.payeeChangeEventsSincePrior, true)"),
  "/state says the since-prior counts are lower bounds");
assert(statePage.includes("sinceFloor ? `since ${sinceFrom"), "the colophon names coverageFrom when the counts are lower bounds");
assert(statePage.includes("index7d?.truncated === true") && statePage.includes("lower bounds (a read stopped at its cap"),
  "the colophon marks the 7-day index as lower bounds when truncated");

console.log("[instrument-ui-test] passed: lower bounds (home index gauges and coverage line, /state colophon and since-prior coverage)");

/* ── The URL that was probed ── */
// The live readout names the URL requested, and where the answer is filed when that differs.
const slashBody = { ...contractPassBody, resource: RESOURCE, probedUrl: RESOURCE + "/" };
const slashView = asReadout(readVerdictView(200, slashBody));
assert.equal(slashView.probedUrl, RESOURCE + "/");
assert.deepEqual(targetLine(slashView), { url: RESOURCE + "/", filedUnder: RESOURCE });
assert.deepEqual(targetLine(asReadout(readVerdictView(200, { ...contractPassBody, probedUrl: RESOURCE }))), { url: RESOURCE, filedUnder: null });
assert.deepEqual(targetLine(contractPass), { url: RESOURCE, filedUnder: null }, "an older body without probedUrl shows resource");
const slashRefusal = asReadout(readVerdictView(422, { ...refusalBody, probedUrl: refusalBody.resource + "/" }));
assert.equal(slashRefusal.probedUrl, refusalBody.resource + "/", "a refusal carries probedUrl too");
assert.deepEqual(targetLine(slashRefusal), { url: refusalBody.resource + "/", filedUnder: refusalBody.resource });
assert.equal(PROBED_AS_GIVEN, "probed as given; filed under");
assert(readoutSource.includes("{target.url ?? \"Resource not reported\"}") && readoutSource.includes("{PROBED_AS_GIVEN} {target.filedUnder}"),
  "the readout's target row shows probedUrl and the note");

// /check/<key> sends the listing's URL as listed, trailing slash kept: the verdict probes the URL as given.
assert(!listingPage.includes("canCheckLive") && !listingPage.includes("normalizeResourceUrl"), "no listing withholds the live check");
assert(listingPage.includes("resource={listing.resource}"));

console.log("[instrument-ui-test] passed: the readout names the URL probed and where the answer is filed; trailing-slash listings are checked live");

/* ── Copy as the safety branch ships it ── */
// multiple_arc_offers counts every Arc Mainnet offer in the header and the body.
assert.equal(CONDITION_SENTENCE.multiple_arc_offers,
  "The challenge (PAYMENT-REQUIRED header and body together) must carry exactly one Arc Mainnet offer that Veyra can read, so there is one payee and one price.");
assert.equal(TRIPPED_SENTENCE.multiple_arc_offers,
  "The challenge carries more than one Arc Mainnet offer, or one that Veyra cannot read, so the payee or the price is ambiguous.");

// /developers: the guard text as the guard 0.2.0 README ships it, and a field reference from the API's lists.
for (const text of [
  "a 5xx whose JSON body carries a block preflight (502",
  "any other 5xx, a 429 or a",
  "A refusal still blocks, including 502",
  "in the PAYMENT-REQUIRED header and in the",
  "every amount the accept states (",
  "<code>amount</code> and <code>maxAmountRequired</code>) must be that amount",
  "blocks with <code>challenge_mismatch</code>. If a PAYMENT-REQUIRED header cannot be read, it blocks with",
  "<code>challenge_unreadable</code> and never passes that header on.",
  "Do not use 0.1.0 (or 0.0.0-stage)",
  // As the guard README says since the round-2 safety fixes:
  "names another payee than <code>payTo</code>, another amount than{\" \"}",
  "or more than <code>budgetUsdc</code>",
  "The guard waits up to 20 seconds for the preflight (<code>verdictTimeoutMs</code>)",
  "seller 10 seconds in all, then refuses it with 502",
]) {
  assert(developersPage.includes(text), `/developers says: ${text}`);
}
// The numbers it states are the guard's and the server's own.
assert(read("sdk/x402-guard/src/index.ts").includes("export const DEFAULT_VERDICT_TIMEOUT_MS = 20_000;"));
assert(read("lib/x402/trust-api/verdict.ts").includes("export const PUBLIC_VERDICT_DEADLINE_MS = 10_000;"));
for (const list of ["PREFLIGHT_CHECK_SCHEMA.properties.status.enum", "PUBLISHED_PREFLIGHT_NOTE_CODES.map", "PUBLISHED_REFERENCE_SOURCES.map"]) {
  assert(developersPage.includes(list), `the field reference lists ${list} from the API's schema`);
}
assert(!/const REFERENCE_SOURCES = \[/.test(developersPage), "no local copy of the reference sources");
assert(developersPage.includes("TRUST_API_VERDICT_TTL_SECONDS / 60"), "the expiry comes from the API's TTL");
assert(developersPage.includes("{error, resource, probedUrl, method, preflight}"), "the refusal body names every field http.ts sends");
assert(developersPage.includes("offer is null, notes is empty"), "a refusal preflight has no offer and no notes");
assert(developersPage.includes("conditions that could not be measured are not_reported (precondition_failed)")
  && !developersPage.includes("every condition after the one that tripped"), "the 422 row claims no order");
assert(developersPage.includes("the catalogued method (or POST) is tried first, and the other only if that finds no Arc offer")
  && !developersPage.includes("GET and POST are tried") && !developersPage.includes("both are"), "/developers says when Auto tries the other method");
assert(readoutSource.includes("measurementRows(view, budget, requestedMethod)") && checkerSource.includes("requestedMethod={outcome.method}"),
  "the live readout knows when the form asked with Auto");
assert(developersPage.includes('["probedUrl", "The URL that was requested'), "probedUrl is explained next to resource");
assert(/\{CONTRACT_BLOCKING_CODES\.length\} conditions today/.test(developersPage), "the count of conditions is derived");

// The footer and the npm tab name the guard release with the filtered 402.
assert(footer.includes("veyra-trust-guard ${GUARD_MIN_VERSION} or later on npm"), "the footer names the guard version");
assert(npmSnippet.note?.includes("in the header and in the body"), "the npm tab says both channels are filtered");

// Whether that release is on npm comes from one flag, and every place that
// offers the guard says the same (round-2 copy). npm serves only 0.0.0-stage
// and 0.1.0 until the owner publishes it; llms.txt keeps its own flag, which
// must agree with this one.
const llmsRoute = read("app/llms.txt/route.ts");
assert.equal(/const GUARD_0_2_0_ON_NPM = (true|false);/.exec(llmsRoute)?.[1], String(GUARD_PUBLISHED),
  "llms.txt and the site agree on whether the guard is on npm");
assert(footer.includes("GUARD_PUBLISHED") && developersPage.includes("GUARD_PUBLISHED"), "the footer and /developers follow the flag");
if (GUARD_PUBLISHED) {
  assert.equal(npmSnippet.eyebrow, `npm · veyra-trust-guard ${GUARD_MIN_VERSION} or later`);
  assert(!npmSnippet.note?.includes(GUARD_NOT_PUBLISHED_NOTE));
} else {
  assert.equal(GUARD_NOT_PUBLISHED_NOTE, "0.2.0 is not on npm yet, so this pinned install fails until it is published.");
  assert.equal(npmSnippet.eyebrow, "npm · veyra-trust-guard 0.2.0 · not on npm yet", "the npm tab says the release is not out");
  assert(npmSnippet.note?.endsWith(GUARD_NOT_PUBLISHED_NOTE), "the npm tab says why its pinned install fails");
  assert(footer.includes("not published yet; do not install 0.1.0"), "the footer link says the release is not out");
  assert(developersPage.includes("is not on npm yet. Until {GUARD_MIN_VERSION} is on npm that install fails"),
    "/developers says the pinned install fails until the release is out");
  assert(llmsRoute.includes("0.2.0 is not on npm yet, so that install fails until it is published."),
    "llms.txt says the pinned install fails until the release is out");
}
// The package the site points to is that release or later, and the README installs the same pin.
const guardPackage = JSON.parse(read("sdk/x402-guard/package.json")) as { name: string; version: string };
assert.equal(guardPackage.name, "veyra-trust-guard");
const [gMajor, gMinor, gPatch] = guardPackage.version.split(".").map(Number);
const [mMajor, mMinor, mPatch] = GUARD_MIN_VERSION.split(".").map(Number);
assert(gMajor === mMajor && (gMinor > mMinor || (gMinor === mMinor && gPatch >= mPatch)),
  `sdk/x402-guard ${guardPackage.version} satisfies ^${GUARD_MIN_VERSION}`);
assert(read("README.md").includes(`npm install veyra-trust-guard@^${GUARD_MIN_VERSION}`), "the README installs the same pinned guard");

/* ── The stored home examples ── */
// TODO(2026-12-01): recapture components/instrument/fixtures/example-pass.json and
// example-block.json from production after the safety deploy (POST
// /api/x402/v1/verdict with Sec-GPC: 1, budgets 1 and 0.01). From then on each
// fixture must carry preflight.checks, one per published code. Until then they
// are older answers, and the home page must say so outside any fold.
let olderExamples = 0;
for (const name of ["example-pass", "example-block"]) {
  const fixture = JSON.parse(read(`components/instrument/fixtures/${name}.json`)) as { status: number; body: unknown };
  const view = asReadout(readVerdictView(fixture.status, fixture.body));
  if (view.checksSource === "api") {
    assert.equal(view.checks.length, PUBLISHED_PREFLIGHT_CODES.length, `${name}: one check per published code`);
  } else {
    // Pending the recapture above.
    assert.equal(view.checks.length, LEGACY_BLOCKING_CODES.length, `${name}: an older answer`);
    olderExamples += 1;
  }
}
assert.equal(LEGACY_EXAMPLE_NOTE,
  "Captured before the API listed its checks: this older answer reports only its result and the codes that tripped, from the 8 conditions it had then. A live check lists all 9 conditions, each as clear, tripped or not reported.");
if (olderExamples > 0) {
  // §02: in the readout, above the grid and its folds, so a phone shows it.
  const noteAt = readoutSource.indexOf("{LEGACY_EXAMPLE_NOTE}");
  assert(noteAt > 0 && noteAt < readoutSource.indexOf("<Fold"), "the §02 example says it is an older answer outside the folds");
  assert(readoutSource.includes('isExample && view.checksSource === "legacy"'), "only a stored older answer carries the note");
  // §03: under its heading, before the strip.
  const blockNote = homePage.indexOf("{LEGACY_EXAMPLE_NOTE}");
  assert(blockNote > homePage.indexOf('id="block-heading"') && blockNote < homePage.indexOf("<BlockStrip"), "§03 says it is an older answer");
}
const blockSource = read("components/instrument/block-strip.tsx");
assert(blockSource.includes("{blockCodeCaption(view)}") && !blockSource.includes("All {total} block conditions"),
  "the code list caption is worded from where the list comes from");
assert.equal(blockCodeCaption(legacyBlock),
  "This older answer names what tripped: 1 of the 8 conditions it had then. It does not report the other 7, which is not a pass of them.");
assert.equal(blockCodeCaption(contractBlock), "All 9 block conditions on this check: 1 tripped, 7 clear, 1 not reported.");

/* ── /state, /developers and narrow screens (round 2) ── */
// /state.json is computed by the same function as /state, but the two are
// recomputed separately: never "the same object".
for (const [name, source] of [["/state", statePage], ["/developers", developersPage]] as const) {
  assert(!/same object/.test(source), `${name} does not call /state.json the same object`);
  assert(source.includes("recomputed every 10 minutes on its own"), `${name} says the two can be minutes apart`);
}
// The home teaser has the sources chart the mockup has, with its window.
assert(homePage.includes("rows={state.sources}") && homePage.includes("Where listings come from"), "the home teaser shows where listings come from");
// The /state card prints each figure's window and when it was computed.
const stateCard = read("app/state/opengraph-image.tsx");
assert(stateCard.includes("-day listings · ${checksDays}-day checks") && stateCard.includes("computed ${computed}"), "the /state card says its windows and time");
for (const label of ["{listingsDays}-day</div>", "{checksDays}-day</div>"]) assert(stateCard.includes(label), `the /state card labels ${label}`);
// Tables: figures never wrap, codes and JSON keys break only at "_" and ".",
// and a table wider than a phone says it scrolls.
assert(/\.ins-table td\.ins-num \{\s*white-space: nowrap;/.test(css), "table figures stay on one line");
assert(/\.ins-table code\.ins-tokens \{\s*overflow-wrap: normal;/.test(css));
const breakable = read("components/instrument/breakable.tsx");
assert(breakable.includes('text[index] === "_" || text[index] === "."') && !breakable.includes("(?<="), "Breakable breaks after _ and . without a lookbehind");
assert(statePage.includes('<code className="ins-tokens">') && developersPage.includes('<code className="ins-tokens">'));
for (const [name, source, region] of [
  ["/state", statePage, 'aria-label="Payee mismatches by payee pair"'],
  ["/state", statePage, 'aria-label="Colophon table"'],
  ["/developers", developersPage, 'aria-label="Refusal bodies"'],
] as const) {
  const at = source.indexOf(region);
  assert(at > 0 && source.lastIndexOf("ins-scroll-hint", at) > source.lastIndexOf("</table>", at), `${name}: a scroll hint above ${region}`);
}
// The status strip wraps below 360px instead of being cut off.
assert(/@media \(max-width: 359px\) \{\s*\.ins-strip-row \{\s*flex-wrap: wrap;/.test(css), "the strip wraps on a 320px screen");

/* ── Load, errors and share cards (round 2) ── */
// The legacy fonts are not preloaded: no instrument page renders them.
const rootLayout = read("app/layout.tsx");
assert((rootLayout.match(/preload: false/g) ?? []).length === 2, "DM Sans and JetBrains Mono are not preloaded");
// A render error on an instrument page stays inside the instrument layout, with a way on.
const instrumentError = read(`${GROUP}/error.tsx`);
assert(instrumentError.startsWith("/**") && instrumentError.includes('"use client";'), "the error boundary is a client component");
assert(instrumentError.includes("onClick={() => retry()}") && instrumentError.includes('href="/#check"') && instrumentError.includes('href="/check"'),
  "the instrument error page offers Try again and links on");
assert(!FORBIDDEN.test(instrumentError));
// Share cards name their image type, and /developers has its own card text.
assert(read("lib/home-metadata.ts").includes('type: "image/png"'), "the site card names its type");
assert(statePage.includes('url: "/state/opengraph-image",\n  type: "image/png"'), "the /state card names its type");
assert(developersPage.includes("const SHARED_TITLE = `${DEVELOPERS_TITLE} | ${BRAND.name}`;")
  && developersPage.includes("twitter: { card: \"summary_large_image\", title: SHARED_TITLE"), "/developers has a branded share title");

console.log("[instrument-ui-test] passed: multiple_arc_offers words, /developers guard text and schema-driven field reference, guard version in the footer and the npm tab");
