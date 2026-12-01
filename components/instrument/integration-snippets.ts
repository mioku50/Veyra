/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The same free check three ways: MCP, the npm guard and REST. Moved here
 * from components/home/connect-agent.tsx so the home tabs and the developer
 * page print the same text.
 *
 * The origin is spelled out rather than imported from
 * lib/erc8004/veyra-registration (which pulls in viem) so client components
 * can use this file; the instrument tests compare the two.
 */

export const SNIPPET_ORIGIN = "https://agent-commerce-six.vercel.app";

/** The endpoint the check form and the examples use. */
export const EXAMPLE_RESOURCE = "https://api.aisa.one/apis/v2/apollo/labels";

export type IntegrationSnippet = {
  id: "mcp" | "npm" | "rest";
  tab: string;
  eyebrow: string;
  title: string;
  body: string;
  /** A version or scope caveat shown under the body. */
  note?: string;
  language: string;
  code: string;
};

export const MCP_URL = `${SNIPPET_ORIGIN}/api/mcp`;
export const VERDICT_URL = `${SNIPPET_ORIGIN}/api/x402/v1/verdict`;

/**
 * The guard release with the filtered 402 and refusals as blocks. The install
 * line is pinned to it, so until it is on npm an install fails instead of
 * resolving 0.1.0, which hands the client the seller's 402 unfiltered and
 * treats a refusal as if the preflight were unavailable.
 */
export const GUARD_MIN_VERSION = "0.2.0";
export const GUARD_INSTALL = `npm install veyra-trust-guard@^${GUARD_MIN_VERSION}`;

/**
 * Whether GUARD_MIN_VERSION is on npm. Until the owner publishes it, npm
 * serves only 0.0.0-stage and 0.1.0, so every place that offers the guard
 * says the pinned install fails until then. app/llms.txt/route.ts keeps the
 * same flag (GUARD_0_2_0_ON_NPM); the instrument tests check that they agree.
 * Set both to true in the change that follows the publish.
 */
export const GUARD_PUBLISHED = false;
export const GUARD_NOT_PUBLISHED_NOTE =
  `${GUARD_MIN_VERSION} is not on npm yet, so this pinned install fails until it is published.`;
export const GUARD_OLD_VERSION_WARNING =
  "Do not use 0.1.0: it returns the seller’s 402 unfiltered and treats refusals as “Veyra unavailable”.";

export const INTEGRATION_SNIPPETS: readonly IntegrationSnippet[] = [
  {
    id: "mcp",
    tab: "MCP",
    eyebrow: "MCP · any MCP client",
    title: "Give your agent the tool",
    body: "The free check and the Arc index as MCP tools. Your agent calls veyra_check_endpoint before it pays. Other clients: add the same URL as an HTTP MCP server named veyra-trust.",
    language: "shell",
    code: `claude mcp add --transport http veyra-trust \\\n  ${MCP_URL}`,
  },
  {
    id: "npm",
    tab: "npm guard",
    eyebrow: GUARD_PUBLISHED
      ? `npm · veyra-trust-guard ${GUARD_MIN_VERSION} or later`
      : `npm · veyra-trust-guard ${GUARD_MIN_VERSION} · not on npm yet`,
    title: "Stop on a block before signing",
    body: "Wraps fetch. On an HTTP 402 it asks Veyra first and throws VeyraBlockedError before your x402 client signs when the preflight blocks or refuses, or when Veyra cannot be reached (the default).",
    note: `From version ${GUARD_MIN_VERSION}, on a pass it hands your client a 402 that holds only the accept the preflight evaluated, in the header and in the body. ${GUARD_OLD_VERSION_WARNING}${
      GUARD_PUBLISHED ? "" : ` ${GUARD_NOT_PUBLISHED_NOTE}`}`,
    language: "typescript",
    code: [
      `// ${GUARD_INSTALL}`,
      'import { createGuardedFetch } from "veyra-trust-guard";',
      "",
      "const guardedFetch = createGuardedFetch({ budgetUsdc: 0.25 });",
      "// Hand guardedFetch to your x402 client.",
      "// Your x402 client still signs, under your own rules.",
    ].join("\n"),
  },
  {
    id: "rest",
    tab: "REST",
    eyebrow: "REST · free · no key",
    title: "Ask before you sign",
    body: "Read preflight.result: pass or block. preflight.blocking names what stopped it. The default budget is 1 USDC. If you pay, pay only preflight.offer, from an x402 v2 client restricted to eip155:5042.",
    language: "shell",
    code: [
      "curl -sS -X POST \\",
      `  ${VERDICT_URL} \\`,
      "  -H 'content-type: application/json' \\",
      `  -d '{"resource":"${EXAMPLE_RESOURCE}","budgetUsdc":0.25}'`,
    ].join("\n"),
  },
] as const;
