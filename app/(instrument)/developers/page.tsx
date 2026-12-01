/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import type { Metadata } from "next";
import Link from "next/link";
import { CodeBlock } from "@/components/instrument/code-block";
import {
  GUARD_INSTALL,
  GUARD_MIN_VERSION,
  GUARD_PUBLISHED,
  INTEGRATION_SNIPPETS,
  MCP_URL,
  VERDICT_URL,
} from "@/components/instrument/integration-snippets";
import {
  CONDITION_SENTENCE,
  NOTE_DETAIL,
  PASS_DOES_NOT_MEAN,
  PREFLIGHT_MEANING,
  REASON_DETAIL,
  REASON_LABEL,
  SOURCE_DETAIL,
  STATUS_DETAIL,
  referenceSourceLabel,
} from "@/components/instrument/plain-language";
import { Breakable } from "@/components/instrument/breakable";
import { SectionHeader } from "@/components/instrument/section-header";
import { CONTRACT_BLOCKING_CODES, NOT_REPORTED_REASONS } from "@/components/instrument/verdict-view";
import { BRAND } from "@/lib/brand";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { DEVELOPERS_DESCRIPTION, DEVELOPERS_TITLE, SITE_OPEN_GRAPH_IMAGE } from "@/lib/home-metadata";
import { ARC_OPENAPI_PATH, ARC_TRUST_API } from "@/lib/x402/trust-api/arc-mainnet";
import {
  PREFLIGHT_CHECK_SCHEMA,
  PUBLISHED_PREFLIGHT_NOTE_CODES,
  PUBLISHED_REFERENCE_SOURCES,
} from "@/lib/x402/trust-api/preflight-schema";
import { TRUST_API_MAX_BUDGET_USDC, TRUST_API_VERDICT_TTL_SECONDS } from "@/lib/x402/trust-api/verdict";

const SHARED_TITLE = `${DEVELOPERS_TITLE} | ${BRAND.name}`;

export const metadata: Metadata = {
  title: DEVELOPERS_TITLE,
  description: DEVELOPERS_DESCRIPTION,
  alternates: { canonical: `${VEYRA_ORIGIN}/developers` },
  openGraph: { title: SHARED_TITLE, description: DEVELOPERS_DESCRIPTION, url: `${VEYRA_ORIGIN}/developers`, images: [SITE_OPEN_GRAPH_IMAGE] },
  // Its own card text: without it the page fell back to the site-wide Twitter title and description.
  twitter: { card: "summary_large_image", title: SHARED_TITLE, description: DEVELOPERS_DESCRIPTION, images: [SITE_OPEN_GRAPH_IMAGE] },
};

const snippet = (id: "mcp" | "npm" | "rest") => INTEGRATION_SNIPPETS.find((entry) => entry.id === id)!;

/* The field reference follows lib/x402/trust-api/preflight.ts (VerdictPreflight,
   PreflightCheck, PreflightOffer) and http.ts (refusal bodies). The code,
   status, reason, note and source lists come from the API's published schema,
   so this page cannot list a different set. */
const CHECK_STATUSES = PREFLIGHT_CHECK_SCHEMA.properties.status.enum;
const VERDICT_TTL_MINUTES = TRUST_API_VERDICT_TTL_SECONDS / 60;

const PREFLIGHT_FIELDS: Array<[string, string]> = [
  ["result", "\"pass\" or \"block\". The answer. Read this field and nothing else to decide. block exactly when summary.tripped > 0."],
  ["blocking[]", "{code, detail, meta?} for each condition that tripped, in the order of checks[]. Empty on pass."],
  ["notes[]", "{code, detail, meta?}: facts that do not block on their own, such as a missing schema or no saved check to compare with. The codes are listed below."],
  ["checks[]", "Every block condition, one entry each, in a fixed order: {code, status, reason?, measured?, reference?, detail?}. Count them; do not assume a number."],
  ["checks[].status", `${CHECK_STATUSES.join(", ")}: see the statuses below. not_reported is not a pass of that condition.`],
  ["checks[].reason", "Present only when status is not_reported: why the condition was not measured (listed below)."],
  ["checks[].measured", "The live value that was compared, when there was one. Addresses are lowercase; USDC is a 6-decimal string."],
  ["checks[].reference", "What the live value was compared with: {source, value, observedAt?}. The sources are listed below."],
  ["checks[].detail", "The blocking signal's text, when the condition tripped."],
  ["summary", "{total, tripped, clear, notReported}: the counts of checks[] by status. total is checks.length."],
  ["offer", "The exact Arc Mainnet USDC accept that was evaluated, addresses lowercase: {scheme, network, asset, payTo, amountAtomic, maxTimeoutSeconds}. Pay only this accept, from an x402 v2 client restricted to eip155:5042 or through the guard: a client that accepts every EVM network signs the first accept it supports, and the note offer_not_first says when that is another one. When a budget is set and that first accept exceeds it or uses an asset that is not a known USDC for its chain, over_budget blocks. null on a refusal."],
  ["meaning", "The sentence at the top of this page, word for word, in every answer."],
  ["evaluatedAt", `ISO time of the evaluation; on a verdict it equals issuedAt. A verdict expires ${VERDICT_TTL_MINUTES} minutes after issuedAt.`],
];

const BESIDE_PREFLIGHT: Array<[string, string]> = [
  ["resource", "The identity the answer is filed under: the URL normalized, without a trailing slash and with the query sorted."],
  ["probedUrl", "The URL that was requested: as you gave it, trailing slash and query kept. A resource that starts or ends with an invisible Unicode space is refused (resource_not_a_url), because fetch would request it percent-encoded into another path."],
  ["method", "The method that was checked. Without one in the request, the catalogued method (or POST) is tried first, and the other only if that finds no Arc offer."],
  ["granted, decision, alerts", "Legacy fields kept for older clients. They are not authoritative and can disagree with preflight: the answer is preflight.result."],
];

const REFUSALS: Array<[string, string, string]> = [
  ["422", "no_payable_challenge, arc_mainnet_not_offered, arc_quote_unavailable", "{error, resource, probedUrl, method, preflight}. preflight.result is block, offer is null, notes is empty, and conditions that could not be measured are not_reported (precondition_failed). Do not pay."],
  ["502", "endpoint_unreachable", `The same body: endpoint_unreachable tripped, the rest not_reported. ${BRAND.name} could not reach the seller; that is a block, not ${BRAND.name} being unavailable. Do not pay.`],
  ["400", "resource_required, resource_not_a_url, resource_scheme_unsupported, resource_credentials_unsupported, method_unsupported, budget_invalid, body_invalid", "{error} only, no preflight: fix the input. Not a verdict."],
  ["429", "rate_limited", "{error} only, no preflight: retry later. Not a verdict."],
  ["503", "unavailable", "{error} only, no preflight: Veyra could not check. That is not a pass."],
];

export default function DevelopersPage() {
  const mcp = snippet("mcp");
  const npm = snippet("npm");
  const rest = snippet("rest");
  return (
    <main className="ins-wrap ins-dev">
      <header className="ins-page-head">
        <p className="ins-label">§ API &amp; MCP — free preflight · Arc Mainnet</p>
        <h1>Call the preflight from your agent</h1>
        <p className="ins-lede">
          One free call before your agent pays an x402 endpoint in USDC on Arc Mainnet. Three ways in: an MCP tool,
          an npm fetch wrapper, or plain REST. No key, no account.
        </p>
        <p className="ins-meaning">
          <span className="ins-label">What pass means</span>
          {PREFLIGHT_MEANING}
        </p>
      </header>

      <section className="ins-sec" aria-labelledby="dev-mcp-heading">
        <SectionHeader n="01" id="dev-mcp-heading" title="MCP server · veyra-trust" meta={MCP_URL} />
        <div className="ins-dev-grid">
          <div className="ins-prose">
            <p>{mcp.body}</p>
            <p>
              The check tool is <code>veyra_check_endpoint</code>. Its result carries the same body as the REST call,
              including <code>preflight.checks</code>; a refusal comes back as an error result that still carries the
              preflight.
            </p>
          </div>
          <CodeBlock code={mcp.code} language={mcp.language} label="MCP install command" />
        </div>
      </section>

      <section className="ins-sec" aria-labelledby="dev-npm-heading">
        <SectionHeader
          n="02"
          id="dev-npm-heading"
          title="npm guard · veyra-trust-guard"
          meta={`version ${GUARD_MIN_VERSION}${GUARD_PUBLISHED ? " or later" : " · not on npm yet"} · your client still signs`}
        />
        <div className="ins-dev-grid">
          <div className="ins-prose">
            <p>
              The guard wraps <code>fetch</code>. When a seller answers HTTP 402, it asks the preflight first and
              throws <code>VeyraBlockedError</code> before your x402 client signs anything if the result is block.
            </p>
            <p className="ins-version-note" role="note">
              <span className="ins-label">Version</span>
              Install it pinned: <code>{GUARD_INSTALL}</code>.{" "}
              {GUARD_PUBLISHED ? null : (
                <>
                  {GUARD_MIN_VERSION} is not on npm yet. Until {GUARD_MIN_VERSION} is on npm that install fails rather
                  than resolve an older release.{" "}
                </>
              )}
              Do not use 0.1.0 (or 0.0.0-stage): it returns the seller&rsquo;s
              402 unfiltered and treats refusals as &ldquo;Veyra unavailable&rdquo;, so with{" "}
              <code>onVeyraUnavailable: &quot;allow&quot;</code> a refusal lets the seller&rsquo;s raw 402 through.
            </p>
            <h3>What blocks</h3>
            <p>
              Any tripped condition, and any refusal from the preflight: a 4xx answer other than 429 or a
              security-check page, or a 5xx whose JSON body carries a block preflight (502{" "}
              <code>endpoint_unreachable</code>). With the default <code>onVeyraUnavailable: &quot;block&quot;</code> it
              also blocks when Veyra cannot be reached: a network error, a timeout, any other 5xx, a 429 or a
              security-check page.
            </p>
            <h3>What &ldquo;allow&rdquo; means</h3>
            <p>
              <code>onVeyraUnavailable: &quot;allow&quot;</code> is fail-open: only when Veyra is unavailable, the
              seller&rsquo;s raw 402 is passed through unchecked. A refusal still blocks, including 502{" "}
              <code>endpoint_unreachable</code> with its block preflight.
            </p>
            <h3>The filtered 402</h3>
            <p>
              From version {GUARD_MIN_VERSION}, on a pass the guard hands your client a rebuilt 402 that holds only the
              accept the preflight evaluated (<code>preflight.offer</code>), in the PAYMENT-REQUIRED header and in the
              body: same scheme, network, asset, payee and amount, and every amount the accept states (
              <code>amount</code> and <code>maxAmountRequired</code>) must be that amount. Its{" "}
              <code>maxTimeoutSeconds</code> must be a whole number of seconds written as a number, the one the offer
              names: a client adds it to the current time, and a window written as text is joined to it instead. If no
              accept matches, it
              blocks with <code>challenge_mismatch</code>. If a PAYMENT-REQUIRED header cannot be read, it blocks with{" "}
              <code>challenge_unreadable</code> and never passes that header on. So does a 402 nested too deeply to
              rebuild: every block is a <code>VeyraBlockedError</code>.
            </p>
            <p>
              It also blocks with <code>challenge_mismatch</code> when the answer contradicts itself or your budget:{" "}
              <code>preflight.offer</code> names another payee than <code>payTo</code>, another amount than{" "}
              <code>priceUsdc</code>, or more than <code>budgetUsdc</code>, or it is not the Arc Mainnet USDC{" "}
              <code>exact</code> offer the preflight evaluates. It does not rely on the server alone to keep your
              budget. A pass that still lists a tripped check is a block, and the preflight is asked about the URL your{" "}
              <code>fetch</code> requested.
            </p>
            <h3>How long it waits</h3>
            <p>
              The guard waits up to 20 seconds for the preflight (<code>verdictTimeoutMs</code>). The preflight gives a
              seller 10 seconds in all, then refuses it with 502 <code>endpoint_unreachable</code>, which the guard
              treats as a block. Keep <code>verdictTimeoutMs</code> above 10 seconds: if the guard gives up first, a slow
              seller counts as Veyra being unavailable.
            </p>
          </div>
          <CodeBlock code={npm.code} language={npm.language} label="veyra-trust-guard example" />
        </div>
      </section>

      <section className="ins-sec" aria-labelledby="dev-rest-heading">
        <SectionHeader n="03" id="dev-rest-heading" title="REST · POST /api/x402/v1/verdict" meta={`free · budget default 1, max ${TRUST_API_MAX_BUDGET_USDC} USDC`} />
        <div className="ins-dev-grid">
          <div className="ins-prose">
            <p>{rest.body}</p>
            <p>
              Body: <code>resource</code> (https URL, required), <code>method</code> (GET or POST, optional; without
              it, the catalogued method or POST is tried first, and the other only if that finds no Arc offer) and{" "}
              <code>budgetUsdc</code> (optional). Endpoint: <code>{VERDICT_URL}</code>.
            </p>
            <p>
              If you pay, pay only <code>preflight.offer</code>, from an x402 v2 client restricted to{" "}
              <code>eip155:5042</code> or through the guard. A client that accepts every EVM network signs the first
              accept it supports, which can be another network&rsquo;s; the note <code>offer_not_first</code> says when.
              When a budget is set and that first accept exceeds it or uses an unknown asset for its chain,{" "}
              <code>over_budget</code> blocks.
              A 402 that a client reads as anything but x402 v2 always blocks (<code>arc_mainnet_usdc_missing</code>):
              x402 v1 has no network name for Arc Mainnet.
            </p>
          </div>
          <CodeBlock code={rest.code} language={rest.language} label="REST curl example" />
        </div>
      </section>

      <section className="ins-sec" aria-labelledby="dev-fields-heading">
        <SectionHeader n="04" id="dev-fields-heading" title="Field reference · preflight" meta="additive; older fields unchanged" />
        <dl className="ins-defs">
          {PREFLIGHT_FIELDS.map(([field, text]) => (
            <div key={field}>
              <dt>preflight.{field}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Block conditions, in API order</h3>
        <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Block conditions">
          <table className="ins-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">checks[].code</th>
                <th scope="col">What is checked</th>
              </tr>
            </thead>
            <tbody>
              {CONTRACT_BLOCKING_CODES.map((code, index) => (
                <tr key={code}>
                  <td>{index + 1}</td>
                  <td>
                    <code className="ins-tokens">
                      <Breakable text={code} />
                    </code>
                  </td>
                  <td>{CONDITION_SENTENCE[code]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ins-fine">
          {CONTRACT_BLOCKING_CODES.length} conditions today, and the list can grow: read <code>checks.length</code>.
          An older server may not send <code>checks</code>; then read <code>blocking</code> and <code>result</code>,
          and treat the payee comparisons as not reported.
        </p>

        <h3 className="ins-subhead">Check statuses</h3>
        <dl className="ins-defs">
          {CHECK_STATUSES.map((status) => (
            <div key={status}>
              <dt>{status}</dt>
              <dd>{STATUS_DETAIL[status]}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Why a condition is not reported</h3>
        <dl className="ins-defs">
          {NOT_REPORTED_REASONS.map((reason) => (
            <div key={reason}>
              <dt>{reason}</dt>
              <dd>
                {REASON_DETAIL[reason]}
                <span className="ins-cell-sub">In a readout: &ldquo;{REASON_LABEL[reason]}&rdquo;</span>
              </dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Note codes</h3>
        <dl className="ins-defs">
          {PUBLISHED_PREFLIGHT_NOTE_CODES.map((code) => (
            <div key={code}>
              <dt>{code}</dt>
              <dd>{NOTE_DETAIL[code]}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Reference sources</h3>
        <dl className="ins-defs">
          {PUBLISHED_REFERENCE_SOURCES.map((source) => (
            <div key={source}>
              <dt>{source}</dt>
              <dd>
                {SOURCE_DETAIL[source]}
                <span className="ins-cell-sub">In a readout: &ldquo;{referenceSourceLabel(source)}&rdquo;</span>
              </dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Next to preflight</h3>
        <dl className="ins-defs">
          {BESIDE_PREFLIGHT.map(([field, text]) => (
            <div key={field}>
              <dt>{field}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Refusals</h3>
        {/* Wider than a phone screen: the last columns sit off-screen inside the region. */}
        <p className="ins-label ins-scroll-hint" aria-hidden="true">
          scrolls →
        </p>
        <div className="ins-table-wrap" tabIndex={0} role="region" aria-label="Refusal bodies">
          <table className="ins-table">
            <thead>
              <tr>
                <th scope="col">HTTP</th>
                <th scope="col">error.code</th>
                <th scope="col">Body</th>
              </tr>
            </thead>
            <tbody>
              {REFUSALS.map(([status, codes, body]) => (
                <tr key={status}>
                  <td>{status}</td>
                  <td>
                    <code className="ins-tokens">
                      <Breakable text={codes} />
                    </code>
                  </td>
                  <td>{body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="ins-subhead">What pass does not mean</h3>
        <ul className="ins-prose">
          {PASS_DOES_NOT_MEAN.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section className="ins-sec" aria-labelledby="dev-links-heading">
        <SectionHeader n="05" id="dev-links-heading" title="References and paid endpoints" meta="Arc Mainnet USDC" />
        <dl className="ins-defs">
          <div>
            <dt>
              <a className="ins-link ins-tap" href={ARC_OPENAPI_PATH}>
                {ARC_OPENAPI_PATH}
              </a>
            </dt>
            <dd>OpenAPI for the Arc catalogue: the free verdict and the paid endpoints.</dd>
          </div>
          <div>
            <dt>
              <a className="ins-link ins-tap" href="/llms.txt">
                /llms.txt
              </a>
            </dt>
            <dd>A plain-text summary for language models.</dd>
          </div>
          <div>
            <dt>
              <a className="ins-link ins-tap" href="/state.json">
                /state.json
              </a>
            </dt>
            <dd>
              The State of Arc x402 figures as JSON, computed by the same function as{" "}
              <Link className="ins-link" href="/state">/state</Link>. Each is recomputed every 10 minutes on its own
              schedule, so the two can be a few minutes apart; <code>computedAt</code> says which reading you have.
            </dd>
          </div>
          <div>
            <dt>{ARC_TRUST_API.history.path}</dt>
            <dd>
              Paid, {ARC_TRUST_API.history.priceUsdc} USDC on Arc. Observed latency, uptime, price and payee changes of
              one endpoint over time.
            </dd>
          </div>
          <div>
            <dt>{ARC_TRUST_API.select.path}</dt>
            <dd>
              Paid, {ARC_TRUST_API.select.priceUsdc} USDC on Arc. {ARC_TRUST_API.select.description}
            </dd>
          </div>
        </dl>
        <p className="ins-fine">
          Veyra never pays and never holds funds. A paid endpoint is paid by your own x402 client under your own rules.
        </p>
      </section>
    </main>
  );
}
