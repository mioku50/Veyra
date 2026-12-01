/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import type { Metadata } from "next";
import Link from "next/link";
import { CodeBlock } from "@/components/instrument/code-block";
import {
  GUARD_INSTALL,
  GUARD_MIN_VERSION,
  INTEGRATION_SNIPPETS,
  MCP_URL,
  VERDICT_URL,
} from "@/components/instrument/integration-snippets";
import {
  CONDITION_SENTENCE,
  PASS_DOES_NOT_MEAN,
  PREFLIGHT_MEANING,
  REASON_LABEL,
  referenceSourceLabel,
} from "@/components/instrument/plain-language";
import { SectionHeader } from "@/components/instrument/section-header";
import { CONTRACT_BLOCKING_CODES, NOT_REPORTED_REASONS } from "@/components/instrument/verdict-view";
import { VEYRA_ORIGIN } from "@/lib/erc8004/veyra-registration";
import { DEVELOPERS_DESCRIPTION, DEVELOPERS_TITLE, SITE_OPEN_GRAPH_IMAGE } from "@/lib/home-metadata";
import { ARC_OPENAPI_PATH, ARC_TRUST_API } from "@/lib/x402/trust-api/arc-mainnet";
import { TRUST_API_MAX_BUDGET_USDC } from "@/lib/x402/trust-api/verdict";

export const metadata: Metadata = {
  title: DEVELOPERS_TITLE,
  description: DEVELOPERS_DESCRIPTION,
  alternates: { canonical: `${VEYRA_ORIGIN}/developers` },
  openGraph: { title: DEVELOPERS_TITLE, description: DEVELOPERS_DESCRIPTION, url: `${VEYRA_ORIGIN}/developers`, images: [SITE_OPEN_GRAPH_IMAGE] },
};

const snippet = (id: "mcp" | "npm" | "rest") => INTEGRATION_SNIPPETS.find((entry) => entry.id === id)!;

const REFERENCE_SOURCES = ["arc_offer_index", "arc_offer_checks", "x402_endpoint_observations", "caller_budget", "arc_mainnet"];

const PREFLIGHT_FIELDS: Array<[string, string]> = [
  ["result", "\"pass\" or \"block\". The answer. Read this field and nothing else to decide."],
  ["blocking[]", "{code, detail, meta?} for each condition that tripped. Empty on pass."],
  ["notes[]", "{code, detail} observations that do not block, such as a missing schema or no saved check to compare with."],
  ["checks[]", "Every block condition, one entry each, in a fixed order: {code, status, reason?, measured?, reference?, detail?}. Count them; do not assume a number."],
  ["checks[].status", "clear (evaluated, did not trip), tripped (stops the payment, and the code is in blocking[]) or not_reported (not measured on this check; reason says why). not_reported is not a pass of that condition."],
  ["checks[].reference", "What the live value was compared with: {source, value, observedAt?}."],
  ["summary", "{total, tripped, clear, notReported}. result is block exactly when tripped > 0."],
  ["offer", "The exact Arc accept that was evaluated: {scheme, network, asset, payTo, amountAtomic, maxTimeoutSeconds}. Pay only this accept. null on a refusal."],
  ["meaning", "What pass means, in words."],
  ["evaluatedAt", "ISO time of the evaluation. A verdict expires five minutes after issuedAt."],
];

const REFUSALS: Array<[string, string, string]> = [
  ["422", "no_payable_challenge, arc_mainnet_not_offered, arc_quote_unavailable", "Carries resource, method and a preflight with result block. Do not pay."],
  ["502", "endpoint_unreachable", "Carries a preflight with result block. Do not pay."],
  ["400", "resource_*, method_unsupported, budget_invalid, body_invalid, resource_credentials_unsupported", "No preflight: fix the input. Not a verdict."],
  ["429", "rate_limited", "No preflight: retry later. Not a verdict."],
  ["503", "unavailable", "No preflight: Veyra could not check. That is not a pass."],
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
          meta={`version ${GUARD_MIN_VERSION} or later · your client still signs`}
        />
        <div className="ins-dev-grid">
          <div className="ins-prose">
            <p>
              The guard wraps <code>fetch</code>. When a seller answers HTTP 402, it asks the preflight first and
              throws <code>VeyraBlockedError</code> before your x402 client signs anything if the result is block.
            </p>
            <p className="ins-version-note" role="note">
              <span className="ins-label">Version</span>
              Install it pinned: <code>{GUARD_INSTALL}</code>. Until {GUARD_MIN_VERSION} is on npm that install fails
              rather than resolve an older release. Do not use 0.1.0: it returns the seller&rsquo;s 402 unfiltered and
              treats refusals as &ldquo;Veyra unavailable&rdquo;, so with <code>onVeyraUnavailable: &quot;allow&quot;</code>{" "}
              a refusal lets the seller&rsquo;s raw 402 through.
            </p>
            <h3>What blocks</h3>
            <p>
              Any tripped condition, and any refusal from the preflight (a 4xx answer other than 429 or a security-check page). With the default{" "}
              <code>onVeyraUnavailable: &quot;block&quot;</code> it also blocks when Veyra cannot be reached: a network
              error, a timeout, a 5xx, a 429 or a security-check page.
            </p>
            <h3>What &ldquo;allow&rdquo; means</h3>
            <p>
              <code>onVeyraUnavailable: &quot;allow&quot;</code> is fail-open: only when Veyra is unavailable, the
              seller&rsquo;s raw 402 is passed through unchecked. A refusal still blocks.
            </p>
            <h3>The filtered 402</h3>
            <p>
              From version {GUARD_MIN_VERSION}, on a pass the guard hands your client a rebuilt 402 that holds only the
              accept the preflight evaluated (<code>preflight.offer</code>): same scheme, network, asset, payee and
              amount. If no accept matches, it blocks with <code>challenge_mismatch</code>.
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
              Body: <code>resource</code> (https URL, required), <code>method</code> (GET or POST, optional; both are
              tried when omitted) and <code>budgetUsdc</code> (optional). Endpoint: <code>{VERDICT_URL}</code>.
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
                    <code>{code}</code>
                  </td>
                  <td>{CONDITION_SENTENCE[code]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ins-fine">
          An older server may not send <code>checks</code>; then read <code>blocking</code> and <code>result</code>,
          and treat the payee comparisons as not reported.
        </p>

        <h3 className="ins-subhead">Why a condition is not reported</h3>
        <dl className="ins-defs">
          {NOT_REPORTED_REASONS.map((reason) => (
            <div key={reason}>
              <dt>{reason}</dt>
              <dd>{REASON_LABEL[reason]}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Reference sources</h3>
        <dl className="ins-defs">
          {REFERENCE_SOURCES.map((source) => (
            <div key={source}>
              <dt>{source}</dt>
              <dd>{referenceSourceLabel(source)}</dd>
            </div>
          ))}
        </dl>

        <h3 className="ins-subhead">Refusals</h3>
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
                    <code>{codes}</code>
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
              The State of Arc x402 figures, the same object <Link className="ins-link" href="/state">/state</Link>{" "}
              renders.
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
