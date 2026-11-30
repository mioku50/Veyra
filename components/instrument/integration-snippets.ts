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
  language: string;
  code: string;
};

export const MCP_URL = `${SNIPPET_ORIGIN}/api/mcp`;
export const VERDICT_URL = `${SNIPPET_ORIGIN}/api/x402/v1/verdict`;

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
    eyebrow: "npm · veyra-trust-guard",
    title: "Stop on a block before signing",
    body: "Wraps fetch. On an HTTP 402 it asks Veyra first and throws VeyraBlockedError before your x402 client signs when the preflight blocks, or when Veyra cannot be reached (the default).",
    language: "typescript",
    code: [
      "// npm install veyra-trust-guard",
      'import { createGuardedFetch } from "veyra-trust-guard";',
      "",
      "const guardedFetch = createGuardedFetch({ budgetUsdc: 0.25 });",
      "// Hand guardedFetch to your x402 client.",
      "// You still review and sign each payment.",
    ].join("\n"),
  },
  {
    id: "rest",
    tab: "REST",
    eyebrow: "REST · free · no key",
    title: "Ask before you sign",
    body: "Read preflight.result: pass or block. preflight.blocking names what stopped it. The default budget is 1 USDC.",
    language: "shell",
    code: [
      "curl -sS -X POST \\",
      `  ${VERDICT_URL} \\`,
      "  -H 'content-type: application/json' \\",
      `  -d '{"resource":"${EXAMPLE_RESOURCE}","budgetUsdc":0.25}'`,
    ].join("\n"),
  },
] as const;
