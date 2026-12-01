/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/* Browser checks for the public Instrument pages, against a running server
   (--base-url). scripts/release-browser-tests.mts runs it against its local
   fixture deployment; it can also be pointed at any local `next start`.

   It only reads. Every request that is not a same-origin GET is aborted, and
   the one POST the pages make, to the free verdict, is answered here with a
   stored contract-format body, so no check ever reaches the server.

   Covered, at 1440 and 390 px, in light and in dark:
   - no horizontal scroll; table figures never wrap, and on a phone a table
     wider than the screen says it scrolls; at 320px the status strip wraps;
   - a "Skip to content" link is the first Tab stop and leads past the
     header;
   - focus ring: every element reached with Tab shows a ring whose colour
     stands out (3:1 or more) from the nearest painted background behind it,
     including links on the faceplates (status strip, footer, readout head);
   - tap targets: every standalone target is at least 44 x 44 px. Inline
     links inside a sentence are exempt, as WCAG 2.5.8 exempts inline
     targets; the run lists how many it exempted;
   - the home page on a phone: the check form and its Run button sit above
     the fold, and the header's "Check" lands on the form with its URL field
     in view;
   - the heading outline (no skipped level), before and after a live check;
   - the check form: empty by default, a placeholder in the hint colour, an
     empty submit that offers the example without running it, an Auto label
     that fits a phone, and a result scroll that honours reduced motion;
   - /check: the labelled method select round-trips ?method= and the list
     holds only that method, and the table says it scrolls on a phone;
   - a live BLOCK and a 422 refusal: the stamp's tally stays one line inside
     its cell, beside the stamp;
   - on a phone, "see notes" opens the closed Notes fold and focuses it, and
     a budget error marks and focuses the budget field, not the URL field;
   - the listing 404 offers the index search. */

import assert from "node:assert/strict";
import { chromium, type Browser, type BrowserContext, type Page, type Request as BrowserRequest } from "playwright";
import { EXAMPLE_RESOURCE } from "../components/instrument/integration-snippets.ts";
import { EMPTY_URL_PROMPT, EMPTY_URL_USE_EXAMPLE, METHOD_AUTO_LABEL, methodHint } from "../components/instrument/plain-language.ts";

function baseUrl() {
  const argument = process.argv.find((value) => value.startsWith("--base-url="));
  return (argument?.slice("--base-url=".length) ?? process.env.BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
}

const BASE = baseUrl();
const ORIGIN = new URL(BASE).origin;
const VERDICT_PATH = "/api/x402/v1/verdict";
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const MIN_TARGET = 44;
const MIN_RING_CONTRAST = 3;

/* ── A stored verdict in the contract format (nine checks), for the mock ── */
const PAYEE = "0x" + "1f3a".repeat(10);
const ARC_USDC = "0x3600000000000000000000000000000000000000";
function mockPass() {
  const issuedAt = new Date();
  const clear = (code: string, extra: Record<string, unknown> = {}) => ({ code, status: "clear", ...extra });
  return {
    verdictVersion: "veyra-trust-api-verdict-v1",
    policyVersion: "veyra-trust-policy-v1",
    resource: EXAMPLE_RESOURCE,
    method: "POST",
    payTo: PAYEE,
    network: "eip155:5042",
    priceUsdc: 0.1,
    probe: { reachable: true, respondedWith402: true, challengeParseable: true, httpStatus: 402, latencyMs: 265, integrityScore: 75 },
    evidence: { coverage: 50, observedDimensions: ["protocol_integrity"], missingDimensions: ["veyra_reputation"], observations: 17 },
    alerts: [],
    issuedAt: issuedAt.toISOString(),
    expiresAt: new Date(issuedAt.getTime() + 300_000).toISOString(),
    signed: false,
    preflight: {
      result: "pass",
      blocking: [],
      notes: [
        { code: "missing_output_schema", detail: "Challenge and catalog do not declare an output schema." },
        { code: "no_saved_check", detail: "No saved check of this endpoint has a live payee to compare with." },
      ],
      checks: [
        clear("endpoint_unreachable", { measured: "HTTP 402 in 265 ms" }),
        clear("no_402_response", { measured: 402 }),
        clear("challenge_unparseable", { measured: "x402 v2, integrity 75/100" }),
        clear("critical_failure"),
        clear("arc_mainnet_usdc_missing", { measured: "eip155:5042", reference: { source: "arc_mainnet", value: ARC_USDC } }),
        clear("multiple_arc_offers", { measured: 1 }),
        clear("over_budget", { measured: "0.100000", reference: { source: "caller_budget", value: "1.000000" } }),
        clear("payto_differs_from_catalog", { measured: PAYEE, reference: { source: "arc_offer_index", value: PAYEE } }),
        { code: "payto_differs_from_last_check", status: "not_reported", reason: "no_saved_check", measured: PAYEE },
      ],
      summary: { total: 9, tripped: 0, clear: 8, notReported: 1 },
      offer: { scheme: "exact", network: "eip155:5042", asset: ARC_USDC, payTo: PAYEE, amountAtomic: "100000", maxTimeoutSeconds: 60 },
      meaning: "pass means no concrete reason not to pay was found.",
      evaluatedAt: issuedAt.toISOString(),
    },
  };
}

/** The contract BLOCK (budget 0.01): over_budget tripped. */
function mockBlock() {
  const body = mockPass();
  const detail = "Quoted price 0.100000 USDC exceeds caller budget 0.010000 USDC.";
  body.preflight.result = "block";
  body.preflight.blocking = [{ code: "over_budget", detail }] as typeof body.preflight.blocking;
  body.preflight.checks = body.preflight.checks.map((check) => check.code === "over_budget"
    ? { code: "over_budget", status: "tripped", measured: "0.100000", reference: { source: "caller_budget", value: "0.010000" }, detail }
    : check) as typeof body.preflight.checks;
  body.preflight.summary = { total: 9, tripped: 1, clear: 7, notReported: 1 };
  return body;
}

/** The contract 422 (§4): arc_mainnet_not_offered, with its block preflight. */
function mockRefusal422() {
  const evaluatedAt = new Date().toISOString();
  const skipped = (code: string) => ({ code, status: "not_reported", reason: "precondition_failed" });
  const detail = "No valid Arc mainnet (eip155:5042) USDC payment option is present.";
  return {
    error: { code: "arc_mainnet_not_offered", message: "The endpoint offered no usable Arc mainnet USDC option in its live x402 challenge." },
    resource: EXAMPLE_RESOURCE,
    method: "POST",
    preflight: {
      result: "block",
      blocking: [{ code: "arc_mainnet_usdc_missing", detail, meta: { network: null } }],
      notes: [],
      checks: [
        { code: "endpoint_unreachable", status: "clear" },
        { code: "no_402_response", status: "clear", measured: 402 },
        { code: "challenge_unparseable", status: "clear" },
        skipped("critical_failure"),
        { code: "arc_mainnet_usdc_missing", status: "tripped", detail },
        skipped("multiple_arc_offers"),
        skipped("over_budget"),
        skipped("payto_differs_from_catalog"),
        skipped("payto_differs_from_last_check"),
      ],
      summary: { total: 9, tripped: 1, clear: 3, notReported: 5 },
      offer: null,
      meaning: "pass means no concrete reason not to pay was found.",
      evaluatedAt,
    },
  };
}

/* ── Request guard: GET on this origin only; the verdict is mocked ── */
type VerdictReply = { status: number; body: unknown };
type Guard = { verdicts: BrowserRequest[]; blocked: string[]; reply: () => VerdictReply };

async function guard(context: BrowserContext): Promise<Guard> {
  const state: Guard = { verdicts: [], blocked: [], reply: () => ({ status: 200, body: mockPass() }) };
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === ORIGIN && url.pathname === VERDICT_PATH) {
      state.verdicts.push(request);
      if (request.method() === "POST") {
        const { status, body } = state.reply();
        return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      }
      state.blocked.push(`${request.method()} ${request.url()}`);
      return route.abort();
    }
    if (url.origin !== ORIGIN || request.method() !== "GET") {
      state.blocked.push(`${request.method()} ${request.url()}`);
      return route.abort();
    }
    return route.continue();
  });
  return state;
}

async function open(browser: Browser, options: {
  width: number;
  height: number;
  scheme: "light" | "dark";
  reducedMotion?: "reduce" | "no-preference";
}) {
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.height },
    colorScheme: options.scheme,
    reducedMotion: options.reducedMotion ?? "no-preference",
    serviceWorkers: "block",
  });
  // Record how scripts ask to scroll, so the reduced-motion choice is visible.
  await context.addInitScript(() => {
    const record: string[] = [];
    Object.defineProperty(window, "__scrollBehaviors", { value: record });
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
      record.push(typeof arg === "object" && arg !== null ? (arg.behavior ?? "auto") : "auto");
      return original.call(this, arg as ScrollIntoViewOptions);
    };
  });
  const requests = await guard(context);
  const page = await context.newPage();
  return { context, page, requests };
}

async function load(page: Page, path: string, expectedStatus = 200) {
  const response = await page.goto(BASE + path, { waitUntil: "load" });
  assert.equal(response?.status(), expectedStatus, `${path} answered ${response?.status()}`);
  // A notFound() page arrives as a streamed payload: its server HTML has an
  // empty body and React renders the shell after the load event. Wait for the
  // shell instead of counting at once.
  const shell = page.locator('[data-surface="instrument"]');
  await shell.first().waitFor({ state: "attached", timeout: 15_000 })
    .catch(() => assert.fail(`${path} never rendered the instrument shell`));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.equal(await shell.count(), 1, `${path} renders in the instrument shell once`);
}

/* ── Audits that run inside the page ── */

/** Runs in the page: the ring of the focused element and what it sits on. */
function focusProbe() {
  const parse = (value: string) => {
    const match = value.match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const [r, g, b, a = "1"] = match[1].split(/[\s,/]+/).filter(Boolean);
    return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
  };
  const luminance = (c: { r: number; g: number; b: number }) => {
    const channel = (v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  };
  const contrast = (x: string, y: string) => {
    const a = parse(x);
    const b = parse(y);
    if (!a || !b) return 0;
    const [hi, lo] = [luminance(a), luminance(b)].sort((m, n) => n - m);
    return (hi + 0.05) / (lo + 0.05);
  };
  /** The nearest element at or above `start` that paints a background. */
  const ground = (start: Element | null) => {
    for (let node = start; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      const parsed = parse(color);
      if (parsed && parsed.a > 0) return { color, where: describe(node) };
    }
    return { color: "rgb(255, 255, 255)", where: "canvas" };
  };
  const describe = (node: Element) => {
    const classes = typeof node.className === "string" ? node.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    return `${node.tagName.toLowerCase()}${classes ? "." + classes : ""}`;
  };

  const element = document.activeElement;
  if (!element || element === document.body || element === document.documentElement) return null;
  const ids = ((window as unknown as { __focusIds?: WeakMap<Element, number> }).__focusIds ??= new WeakMap());
  const counter = window as unknown as { __focusNext?: number };
  let id = ids.get(element);
  if (id === undefined) {
    id = (counter.__focusNext = (counter.__focusNext ?? 0) + 1);
    ids.set(element, id);
  }
  const style = getComputedStyle(element);
  const label = `${describe(element)} "${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  const faceplate = element.closest(".ins-strip, .ins-footer, .ins-ro-head")?.className.split(/\s+/)[0] ?? null;
  const outlineWidth = parseFloat(style.outlineWidth) || 0;
  if (style.outlineStyle !== "none" && outlineWidth > 0) {
    // The ring is drawn outside the element, over its parent's ground.
    const behind = ground(element.parentElement);
    return { id, label, faceplate, kind: "outline", width: outlineWidth, ring: style.outlineColor, ground: behind.color,
      where: behind.where, ratio: contrast(style.outlineColor, behind.color), visible: element.matches(":focus-visible") };
  }
  // A field draws its ring on the label cell around it (.ins-f:focus-within).
  const cell = element.closest(".ins-f");
  if (cell) {
    const shadow = getComputedStyle(cell).boxShadow;
    const ring = shadow.match(/rgba?\([^)]+\)/)?.[0] ?? "";
    const behind = ground(cell);
    return { id, label, faceplate, kind: "cell", width: shadow === "none" ? 0 : 2, ring, ground: behind.color,
      where: behind.where, ratio: ring ? contrast(ring, behind.color) : 0, visible: true };
  }
  return { id, label, faceplate, kind: "none", width: 0, ring: "", ground: "", where: "", ratio: 0, visible: element.matches(":focus-visible") };
}

type FocusResult = NonNullable<ReturnType<typeof focusProbe>>;

/** Tab through the page from the top and check every ring. */
async function auditFocus(page: Page, where: string) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.scrollTo(0, 0);
  });
  const seen = new Set<number>();
  const results: FocusResult[] = [];
  for (let step = 0; step < 400; step += 1) {
    await page.keyboard.press("Tab");
    const result = await page.evaluate(focusProbe);
    if (!result || seen.has(result.id)) break;
    seen.add(result.id);
    results.push(result);
  }
  assert(results.length > 3, `${where}: Tab reached ${results.length} elements`);
  for (const result of results) {
    assert(result.kind !== "none", `${where}: ${result.label} shows no focus ring`);
    assert(result.width >= 2, `${where}: ${result.label} has a ${result.width}px ring`);
    assert(result.ratio >= MIN_RING_CONTRAST,
      `${where}: the ring of ${result.label} is ${result.ring} on ${result.ground} (${result.where}), contrast ${result.ratio.toFixed(2)}`);
  }
  const onFooter = results.filter((result) => result.faceplate === "ins-footer").length;
  assert(onFooter > 0, `${where}: Tab never reached the footer faceplate`);

  // The status strip and the readout head carry no links today. A probe link
  // on each shows that the faceplate rule covers them too.
  for (const plate of [".ins-strip", ".ins-ro-head"]) {
    const placed = await page.evaluate((selector) => {
      const host = document.querySelector(selector);
      if (!host) return false;
      const probe = document.createElement("a");
      probe.href = "#focus-probe";
      probe.textContent = "focus probe";
      probe.dataset.focusProbe = "";
      host.appendChild(probe);
      probe.focus();
      return true;
    }, plate);
    if (!placed) continue;
    const result = await page.evaluate(focusProbe);
    assert(result && result.kind === "outline", `${where}: no ring on a link in ${plate}`);
    assert(result.visible, `${where}: the probe in ${plate} is not :focus-visible`);
    assert(result.ratio >= MIN_RING_CONTRAST,
      `${where}: a link in ${plate} gets ${result.ring} on ${result.ground}, contrast ${result.ratio.toFixed(2)}`);
    await page.evaluate(() => document.querySelectorAll("[data-focus-probe]").forEach((node) => node.remove()));
  }
  return { reached: results.length, footer: onFooter };
}

/** Runs in the page: every visible target smaller than 44 x 44. */
function targetProbe(min: number) {
  const visible = (node: Element) => {
    if (node.closest("[hidden]")) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (node as HTMLElement).checkVisibility?.({ visibilityProperty: true }) !== false;
  };
  /* An inline link inside a sentence is exempt (WCAG 2.5.8, "inline"): it is
     laid out as text, and the sentence around it has words of its own. */
  const inlineProse = (node: Element) => {
    if (node.tagName !== "A" || getComputedStyle(node).display !== "inline") return false;
    const parent = node.parentElement;
    if (!parent) return false;
    const own = (node.textContent ?? "").trim();
    const around = (parent.textContent ?? "").replace(own, "").replace(/[\s·—–,.;:()→←]+/g, "");
    return around.length > 0;
  };
  const small: string[] = [];
  const exempt: string[] = [];
  let checked = 0;
  for (const node of document.querySelectorAll('a[href], button, summary, select, input:not([type="hidden"]), textarea, [role="tab"]')) {
    if (!visible(node)) continue;
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (inlineProse(node)) {
      exempt.push(text);
      continue;
    }
    // A field's target is its whole label cell.
    const target = node.matches("input, select, textarea") ? (node.closest("label") ?? node) : node;
    const rect = target.getBoundingClientRect();
    checked += 1;
    if (rect.width < min - 0.5 || rect.height < min - 0.5) {
      small.push(`${node.tagName.toLowerCase()} "${text}" ${Math.round(rect.width)}x${Math.round(rect.height)}`);
    }
  }
  return { small, exempt, checked };
}

/** Runs in the page: headings in reading order, skipping hidden ones. */
function outlineProbe() {
  return [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")]
    .filter((node) => !node.closest("[hidden]") && (node as HTMLElement).checkVisibility?.() !== false)
    .map((node) => ({ level: Number(node.tagName.slice(1)), text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) }));
}

function assertOutline(headings: Array<{ level: number; text: string }>, where: string) {
  assert(headings.length > 0, `${where}: no headings`);
  assert.equal(headings[0].level, 1, `${where}: the first heading is h${headings[0].level} "${headings[0].text}"`);
  assert.equal(headings.filter((heading) => heading.level === 1).length, 1, `${where}: one h1`);
  for (let index = 1; index < headings.length; index += 1) {
    const [before, current] = [headings[index - 1], headings[index]];
    assert(current.level <= before.level + 1,
      `${where}: h${before.level} "${before.text}" is followed by h${current.level} "${current.text}"`);
  }
}

/** The first Tab stop is "Skip to content", visible once focused, and it
 *  moves the next Tab stop past the strip and the header. */
async function skipLink(page: Page, where: string) {
  // blur() alone leaves the browser's sequential focus starting point where the
  // last focused node was (auditFocus ends on a probe link it removes), so the
  // next Tab would continue from there. Focusing the body moves that starting
  // point to the top of the document, as on a fresh load.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const body = document.body;
    const hadTabIndex = body.hasAttribute("tabindex");
    if (!hadTabIndex) body.setAttribute("tabindex", "-1");
    body.focus({ preventScroll: true });
    if (!hadTabIndex) body.removeAttribute("tabindex");
    window.scrollTo(0, 0);
  });
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    const box = element?.getBoundingClientRect();
    return { text: element?.textContent?.trim() ?? "", href: element?.getAttribute("href"), width: box?.width ?? 0, height: box?.height ?? 0 };
  });
  assert.equal(first.text, "Skip to content", `${where}: the first Tab stop is the skip link`);
  assert.equal(first.href, "#content");
  assert(first.height >= MIN_TARGET && first.width >= MIN_TARGET, `${where}: the focused skip link is ${Math.round(first.width)}x${Math.round(first.height)}`);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const next = await page.evaluate(() => {
    const element = document.activeElement;
    return Boolean(element && document.getElementById("content")?.contains(element));
  });
  assert(next, `${where}: after the skip link, Tab lands inside the page content`);
}

/** Runs in the page: table figures that wrap, and wide tables without a "scrolls" hint. */
function tableProbe() {
  const wrapped = [...document.querySelectorAll(".ins-table td.ins-num")].filter((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
  }).map((cell) => (cell.textContent ?? "").trim());
  const unhinted = [...document.querySelectorAll(".ins-table-wrap")].filter((wrap) => {
    if (wrap.scrollWidth <= wrap.clientWidth + 1) return false;
    const hint = wrap.previousElementSibling;
    return !(hint?.classList.contains("ins-scroll-hint") && (hint as HTMLElement).checkVisibility?.() !== false);
  }).map((wrap) => wrap.getAttribute("aria-label"));
  return { wrapped, unhinted };
}

async function noHorizontalScroll(page: Page, where: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  assert(scroll <= client + 1, `${where}: scrolls sideways (${scroll} > ${client})`);
}

async function settledScroll(page: Page) {
  let last = -1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const y = await page.evaluate(() => window.scrollY);
    if (y === last) return y;
    last = y;
    await page.waitForTimeout(100);
  }
  return last;
}

/* ── The run ── */
const browser = await chromium.launch({ headless: true });
const summary: string[] = [];
try {
  // A listing key from the index, for /check/<key>, when the index has rows.
  let listingPath: string | null = null;
  {
    const { context, page, requests } = await open(browser, { width: 1440, height: 900, scheme: "light" });
    await load(page, "/check");
    const href = await page.locator('a.ins-row-link[href^="/check/"]').first().getAttribute("href").catch(() => null);
    listingPath = href && /^\/check\/[^/?#]+$/.test(href) ? href : null;
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  const missingPath = "/check/" + "f".repeat(64);
  const pages: Array<[string, number]> = [["/", 200], ["/check", 200], ["/state", 200], ["/developers", 200], [missingPath, 404]];
  if (listingPath) pages.push([listingPath, 200]);
  else summary.push("no listing in the index, /check/<key> skipped");

  /* Overflow, focus rings and targets on every page, both widths, both themes. */
  for (const viewport of WIDTHS) {
    for (const scheme of SCHEMES) {
      const { context, page, requests } = await open(browser, { ...viewport, scheme });
      for (const [path, status] of pages) {
        const where = `${path} at ${viewport.width}px, ${scheme}`;
        await load(page, path, status);
        await noHorizontalScroll(page, where);
        const tables = await page.evaluate(tableProbe);
        assert.deepEqual(tables.wrapped, [], `${where}: table figures wrap`);
        if (viewport.width < 760) assert.deepEqual(tables.unhinted, [], `${where}: tables wider than the screen with no "scrolls" hint`);
        const focus = await auditFocus(page, where);
        if (scheme === "light") await skipLink(page, where);
        if (scheme === "light") {
          const targets = await page.evaluate(targetProbe, MIN_TARGET);
          assert.deepEqual(targets.small, [], `${where}: targets under ${MIN_TARGET}x${MIN_TARGET}`);
          summary.push(`${where}: ${focus.reached} focus rings (${focus.footer} on the footer), ${targets.checked} targets ≥ 44x44, ${targets.exempt.length} inline prose links exempt`);
        } else {
          summary.push(`${where}: ${focus.reached} focus rings (${focus.footer} on the footer)`);
        }
        assertOutline(await page.evaluate(outlineProbe), where);
      }
      assert.deepEqual(requests.verdicts, [], "no page sends a verdict on its own");
      assert.deepEqual(requests.blocked, [], "only same-origin GETs");
      await context.close();
    }
  }

  /* A 320px screen: the status strip wraps instead of cutting off the time. */
  {
    const { context, page, requests } = await open(browser, { width: 320, height: 640, scheme: "light" });
    for (const path of ["/", "/state"]) {
      await load(page, path);
      await noHorizontalScroll(page, `${path} at 320px`);
      const strip = await page.locator(".ins-strip-row").evaluate((row) => ({ scroll: row.scrollWidth, client: row.clientWidth }));
      assert(strip.scroll <= strip.client + 1, `${path} at 320px: the status strip is cut off (${strip.scroll} > ${strip.client})`);
    }
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  summary.push("320px: the status strip wraps instead of cutting off the time");

  /* The phone: the form above the fold, and "Check" lands on it. */
  for (const scheme of SCHEMES) {
    const { context, page, requests } = await open(browser, { width: 390, height: 844, scheme });
    await load(page, "/");
    const formTop = await page.locator("form.ins-checkform").evaluate((form) => form.getBoundingClientRect().top + window.scrollY);
    assert(formTop < 844, `the check form starts at ${Math.round(formTop)}px on a 390x844 phone (${scheme})`);
    // Run itself is above the fold too, not only the top of the form.
    const runBottom = await page.locator("form.ins-checkform button[type=submit]").evaluate((button) => button.getBoundingClientRect().bottom + window.scrollY);
    assert(runBottom <= 844, `Run preflight ends at ${Math.round(runBottom)}px on a 390x844 phone (${scheme})`);
    const select = await page.getByRole("combobox", { name: "Method", exact: true }).evaluate((node) => {
      const element = node as HTMLSelectElement;
      const style = getComputedStyle(element);
      const context2d = document.createElement("canvas").getContext("2d")!;
      context2d.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = element.options[element.selectedIndex].text;
      const hint = document.getElementById(element.getAttribute("aria-describedby") ?? "");
      return {
        text,
        width: context2d.measureText(text).width,
        room: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        hint: hint?.textContent ?? null,
        hintLines: hint ? Math.round(hint.getBoundingClientRect().height / parseFloat(getComputedStyle(hint).lineHeight)) : 0,
      };
    });
    assert.equal(select.text, METHOD_AUTO_LABEL);
    assert(select.width <= select.room, `"${select.text}" needs ${select.width.toFixed(1)}px, the select has ${select.room}px`);
    assert.equal(select.hint, methodHint(""));
    assert.equal(select.hintLines, 1, "the method hint fits on one line");

    for (const route of ["menu", "direct"] as const) {
      if (route === "menu") {
        await load(page, "/state");
        await page.locator(".ins-menu > summary").click();
        await page.getByTestId("instrument-menu").getByRole("link", { name: "Check", exact: true }).click();
        await page.waitForURL(BASE + "/#check");
      } else {
        // A fresh document, so the hash is applied by a real load.
        await page.goto("about:blank");
        await load(page, "/#check");
      }
      await settledScroll(page);
      const landing = await page.evaluate(() => {
        const form = document.querySelector("#check form.ins-checkform")!.getBoundingClientRect();
        const input = document.querySelector<HTMLInputElement>('#check input[name="resource"]')!.getBoundingClientRect();
        return { formTop: form.top, inputTop: input.top, inputBottom: input.bottom, height: window.innerHeight };
      });
      assert(landing.formTop >= -1 && landing.formTop < 120, `/#check (${route}, ${scheme}): the form is at ${Math.round(landing.formTop)}px`);
      assert(landing.inputTop >= 0 && landing.inputBottom <= landing.height,
        `/#check (${route}, ${scheme}): the URL field is at ${Math.round(landing.inputTop)}–${Math.round(landing.inputBottom)}px`);
    }
    assert.deepEqual(requests.verdicts, []);
    assert.deepEqual(requests.blocked, []);
    await context.close();
    summary.push(`390x844 ${scheme}: form at ${Math.round(formTop)}px, Run ends at ${Math.round(runBottom)}px; "Check" from the menu and /#check land on the URL field; "${select.text}" fits (${select.width.toFixed(0)} of ${select.room}px)`);
  }

  /* The check form, then a live readout, with and without reduced motion. */
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const { context, page, requests } = await open(browser, { width: 1440, height: 900, scheme: "light", reducedMotion });
    await load(page, "/");
    const url = page.getByLabel("Target URL");
    assert.equal(await url.inputValue(), "", "the URL field starts empty");
    // The placeholder is a hint, not a value: it starts with "e.g." and, being
    // text, keeps 4.5:1 against the field (WCAG 1.4.3).
    const placeholder = await url.evaluate((input) => {
      const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
      const luminance = ([r, g, b]: number[]) => {
        const channel = (v: number) => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      let ground = "rgb(255, 255, 255)";
      for (let node: Element | null = input; node; node = node.parentElement) {
        const color = getComputedStyle(node).backgroundColor;
        if ((rgb(color)[3] ?? 1) > 0 && !/rgba\(0, 0, 0, 0\)|transparent/.test(color)) {
          ground = color;
          break;
        }
      }
      const text = getComputedStyle(input, "::placeholder").color;
      const [hi, lo] = [luminance(rgb(text)), luminance(rgb(ground))].sort((a, b) => b - a);
      return { text: (input as HTMLInputElement).placeholder, ratio: (hi + 0.05) / (lo + 0.05) };
    });
    assert(placeholder.text.startsWith("e.g. "), `the placeholder reads as an example: "${placeholder.text}"`);
    assert(placeholder.ratio >= 4.5, `the placeholder contrast is ${placeholder.ratio.toFixed(2)}:1`);

    const run = page.getByRole("button", { name: "Run preflight →", exact: true });
    await run.click();
    const prompt = page.getByRole("alert").filter({ hasText: EMPTY_URL_PROMPT });
    await prompt.waitFor();
    assert.equal(await url.getAttribute("aria-invalid"), "true");
    assert.equal(requests.verdicts.length, 0, "an empty submit sends nothing");
    await prompt.getByRole("button", { name: EMPTY_URL_USE_EXAMPLE, exact: true }).click();
    assert.equal(await url.inputValue(), EXAMPLE_RESOURCE, "the prompt fills in the example");
    assert.equal(await url.evaluate((input) => input === document.activeElement), true, "focus returns to the URL field");
    await prompt.waitFor({ state: "detached" });
    assert.equal(requests.verdicts.length, 0, "filling in the example does not run it");

    assertOutline(await page.evaluate(outlineProbe), "/ before a check");
    await run.click();
    await page.getByRole("heading", { name: "No concrete reason not to pay.", exact: true }).waitFor();
    assert.equal(requests.verdicts.length, 1);
    assert.equal(requests.verdicts[0].method(), "POST");
    assert.deepEqual(requests.verdicts[0].postDataJSON(), { resource: EXAMPLE_RESOURCE }, "Auto sends no method");
    const headings = await page.evaluate(outlineProbe);
    assertOutline(headings, "/ after a check");
    const live = headings.findIndex((heading) => heading.text === "No concrete reason not to pay.");
    assert.deepEqual(headings[live - 1], { level: 2, text: "Your readout" }, "the live readout sits under an h2 'Your readout'");
    await page.waitForFunction(() => (window as unknown as { __scrollBehaviors: string[] }).__scrollBehaviors.length > 0);
    const behaviors = await page.evaluate(() => (window as unknown as { __scrollBehaviors: string[] }).__scrollBehaviors);
    assert.equal(behaviors.at(-1), reducedMotion === "reduce" ? "auto" : "smooth", `result scroll with ${reducedMotion}`);
    assert.deepEqual(requests.blocked, []);
    await context.close();
    summary.push(`/ with ${reducedMotion}: empty field, "e.g." placeholder at ${placeholder.ratio.toFixed(1)}:1, empty submit offers the example without a request, live readout under "Your readout", scroll ${behaviors.at(-1)}`);
  }

  /* /check: the method select round-trips and filters, and the table says it scrolls. */
  let filteredRows = 0;
  for (const viewport of WIDTHS) {
    const { context, page, requests } = await open(browser, { ...viewport, scheme: "light" });
    await load(page, "/check?method=GET");
    const method = page.getByRole("combobox", { name: "Method", exact: true });
    assert.equal(await method.inputValue(), "GET", "?method=GET selects GET");
    assert.deepEqual(await method.locator("option").allTextContents(), ["All", "GET", "POST"]);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL((target) => target.pathname === "/check" && target.searchParams.get("method") === "GET");
    assert.equal(await page.getByRole("combobox", { name: "Method", exact: true }).inputValue(), "GET", "the choice survives a search");
    // The index query applies the method: a GET list holds GET listings only.
    const rowMethods = (await page.locator(".ins-idx-table tbody tr td:nth-child(2)").allTextContents()).map((text) => text.trim());
    assert(rowMethods.every((value) => value === "GET"), `?method=GET lists only GET rows, got ${[...new Set(rowMethods)].join(", ")}`);
    filteredRows = Math.max(filteredRows, rowMethods.length);
    for (const href of await page.locator('nav[aria-label="Endpoint pages"] a').evaluateAll((links) => links.map((link) => link.getAttribute("href")))) {
      assert(href && new URL(href, BASE).searchParams.get("method") === "GET", `page link ${href} keeps the method`);
    }
    const table = page.locator(".ins-idx-table");
    if (await table.count()) {
      const hint = page.locator(".ins-scroll-hint");
      assert.equal(await hint.isVisible(), viewport.width < 760, `the scroll hint shows only on a phone (${viewport.width}px)`);
      if (viewport.width < 760) {
        const order = await page.evaluate(() => {
          const hintBox = document.querySelector(".ins-scroll-hint")!.getBoundingClientRect();
          const tableBox = document.querySelector(".ins-idx-table")!.getBoundingClientRect();
          return hintBox.bottom <= tableBox.top + 1;
        });
        assert(order, "the hint sits above the table");
      }
    }
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  summary.push(`/check: Method (All, GET, POST) round-trips ?method= through search and page links and filters the list (${filteredRows} GET rows, no other method); 'scrolls →' only below 760px`);

  /* A live BLOCK and a refusal: the tally beside the stamp stays one line in its cell. */
  for (const viewport of WIDTHS) {
    const { context, page, requests } = await open(browser, { ...viewport, scheme: "light" });
    for (const [name, reply] of [
      ["BLOCK", () => ({ status: 200, body: mockBlock() })],
      ["422 refusal", () => ({ status: 422, body: mockRefusal422() })],
    ] as Array<[string, () => VerdictReply]>) {
      const where = `${name} at ${viewport.width}px`;
      requests.reply = reply;
      await load(page, "/");
      await page.getByLabel("Target URL").fill(EXAMPLE_RESOURCE);
      await page.getByRole("button", { name: "Run preflight →", exact: true }).click();
      await page.getByRole("heading", { name: "Do not pay.", exact: true }).waitFor();
      const tally = await page.locator(".ins-live-readout .ins-srow-tally").evaluate((cell) => {
        const number = cell.querySelector("b")!;
        const label = cell.querySelector(".ins-label")!;
        const row = cell.closest(".ins-srow")!.getBoundingClientRect();
        const style = getComputedStyle(number);
        const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
        return {
          text: (number.textContent ?? "").trim(),
          overflow: cell.scrollWidth - cell.clientWidth,
          lines: Math.round(number.getBoundingClientRect().height / line),
          labelRight: label.getBoundingClientRect().right,
          rowRight: row.right,
          rowTop: row.top,
          cellTop: cell.getBoundingClientRect().top,
          cellWidth: cell.clientWidth,
        };
      });
      assert.equal(tally.text, "1 / 9", where);
      assert(tally.overflow <= 0, `${where}: the tally cell overflows by ${tally.overflow}px (${tally.cellWidth}px wide)`);
      assert.equal(tally.lines, 1, `${where}: "${tally.text}" wraps onto ${tally.lines} lines`);
      assert(tally.labelRight <= tally.rowRight + 0.5, `${where}: the tally label ends ${Math.round(tally.labelRight - tally.rowRight)}px past the row`);
      if (viewport.width >= 1000) assert(Math.abs(tally.cellTop - tally.rowTop) < 2, `${where}: the tally sits beside the stamp`);
    }
    assert.equal(requests.verdicts.length, 2);
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  summary.push("BLOCK and 422 refusal readouts at 1440 and 390px: \"1 / 9\" stays one line inside the tally cell, beside the stamp");

  /* On a phone the folds start closed: "see notes" opens the Notes fold. */
  {
    const { context, page, requests } = await open(browser, { width: 390, height: 844, scheme: "light" });
    await load(page, "/");
    const url = page.getByLabel("Target URL");
    const budget = page.getByLabel("Budget, USDC");
    await url.fill(EXAMPLE_RESOURCE);
    // A budget out of range: the error is about the budget field.
    await budget.fill("9");
    await page.getByRole("button", { name: "Run preflight →", exact: true }).click();
    const alert = page.getByRole("alert").filter({ hasText: "budget" });
    await alert.waitFor();
    const alertId = await alert.getAttribute("id");
    assert.equal(await budget.getAttribute("aria-invalid"), "true", "a budget error marks the budget field");
    assert((await budget.getAttribute("aria-describedby"))?.split(" ").includes(alertId!), "the budget field is described by the error");
    assert.equal(await url.getAttribute("aria-invalid"), null, "the URL field is not marked for a budget error");
    assert.equal(await url.getAttribute("aria-describedby"), null);
    assert.equal(await budget.evaluate((input) => input === document.activeElement), true, "focus moves to the budget field");
    assert.equal(requests.verdicts.length, 0, "an invalid budget sends nothing");
    await budget.fill("");
    await page.getByRole("button", { name: "Run preflight →", exact: true }).click();
    await page.getByRole("heading", { name: "No concrete reason not to pay.", exact: true }).waitFor();
    const live = page.locator(".ins-live-readout");
    const notes = live.locator("details.ins-fold").filter({ has: page.locator("summary", { hasText: "Notes" }) });
    assert.equal(await notes.evaluate((node) => (node as HTMLDetailsElement).open), false, "the Notes fold starts closed on a phone");
    await live.getByRole("link", { name: "see notes", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "SUMMARY");
    const after = await notes.evaluate((node) => ({
      open: (node as HTMLDetailsElement).open,
      focused: node.querySelector("summary") === document.activeElement,
      hash: window.location.hash,
    }));
    assert(after.open, "see notes opens the Notes fold");
    assert(after.focused, "focus moves to the Notes summary");
    assert.equal(after.hash, `#${await notes.getAttribute("id")}`);
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  summary.push('390px: a budget error marks and focuses the budget field; "see notes" opens the closed Notes fold and focuses its summary');

  /* The listing 404 points to the index search. */
  {
    const { context, page, requests } = await open(browser, { width: 390, height: 844, scheme: "light" });
    await load(page, missingPath, 404);
    const search = page.locator('form[role="search"][action="/check"]');
    await search.first().waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(await search.count(), 1, "the 404 offers the index search");
    await search.locator('input[name="q"]').fill("api");
    await search.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL((target) => target.pathname === "/check" && target.searchParams.get("q") === "api");
    assert.deepEqual(requests.blocked, []);
    await context.close();
  }
  summary.push(`${missingPath.slice(0, 16)}…: 404 inside the shell with the index search`);

  console.log(summary.map((line) => `  ${line}`).join("\n"));
  console.log("[instrument-browser-test] passed: overflow, focus rings on paper and faceplate, 44px targets, heading outline, phone form position and /#check landing, empty URL field, reduced-motion scroll, /check method round-trip and scroll hint, BLOCK and refusal tally, 404 search");
} finally {
  await browser.close();
}
