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
  INTEGRATION_SNIPPETS,
  SNIPPET_ORIGIN,
} from "../components/instrument/integration-snippets.ts";
import {
  CONDITION_SENTENCE,
  HEADLINE,
  LEGEND,
  METHOD_AUTO_LABEL,
  NEXT_IF_YOU_PAY,
  NO_ANSWER_HEADLINE,
  PASS_DOES_NOT_MEAN,
  PREFLIGHT_MEANING,
  REASON_LABEL,
  TRIPPED_SENTENCE,
  evaluatedLine,
  friendlyVerdictError,
  headline,
  measurementRows,
  methodHint,
  nextSteps,
  noAnswerCopy,
  noPayableChallengeAdvice,
  reasonLabel,
  tallyLine,
  verdictSentences,
} from "../components/instrument/plain-language.ts";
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
assert.match(measurementRows(contractPass, null).find((row) => row.key === "network")?.measuredSub ?? "", /1 Arc USDC offer/);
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
assert.equal(reasonLabel("precondition_failed"), "an earlier condition tripped");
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
];
for (const view of [legacyPass, legacyBlock, contractPass, contractBlock, contradictory, refusal, perRequest]) {
  readoutStrings.push(headline(view), tallyLine(view), evaluatedLine(view), ...verdictSentences(view));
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
for (const name of ["verdict-view.ts", "plain-language.ts", "format.ts", "readout-panel.tsx", "stamp.tsx", "fold.tsx",
  "breakable.tsx", "no-answer-panel.tsx", "block-strip.tsx", "code-block.tsx", "integration-tabs.tsx", "integration-snippets.ts"]) {
  const source = read(`components/instrument/${name}`);
  assert(!/from "(@\/lib|\.\/identity)/.test(source), `${name} imports a server module`);
}

/* ── Check form ── */
assert(checkerSource.includes("readVerdictView(status, body)"), "every response goes through readVerdictView");
assert(!checkerSource.includes("DECISION_LABELS") && !checkerSource.includes("EndpointVerdictCard"));
assert(checkerSource.includes('"/api/x402/v1/verdict"') && checkerSource.includes('"X-Veyra-Source": "web"'));
// Auto-detect is the default (the first option, empty value). Its label fits a
// half-width cell on a phone; the hint under the select says what it does.
assert(checkerSource.includes('<option value="">{METHOD_AUTO_LABEL}</option>'), "method auto-detect is the default");
assert.equal(METHOD_AUTO_LABEL, "Auto");
assert.equal(methodHint(""), "tries GET and POST");
assert.equal(methodHint("GET"), "GET only");
assert(checkerSource.includes("aria-describedby={methodHintId}"), "the method hint describes the select");
assert(checkerSource.includes("parsed.username || parsed.password"), "URL credentials never leave the browser");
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
   reader keeps local constants (it imports nothing), so they are pinned here to
   the server's, and real builder output is fed through readVerdictView. */
assert.deepEqual([...CONTRACT_BLOCKING_CODES], [...PREFLIGHT_BLOCKING_CODES], "the UI's condition list is the API's, in order");
assert.equal(PREFLIGHT_MEANING, PREFLIGHT_PASS_DISCLAIMER, "the UI says what pass means in the API's words");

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
