/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { arcTrustApiOpenApi } from "../lib/x402/trust-api/arc-openapi.ts";

const root = resolve(import.meta.dirname, "..");
const canonicalPath = resolve(root, "public/openapi/veyra-agent-api-v1.json");

const spec = JSON.parse(readFileSync(canonicalPath, "utf8"));

spec.info = {
  title: "Veyra Agent API",
  version: "0.3.0-beta.1",
  description:
    "Veyra Trust API on Arc mainnet and developer APIs for verified workflows, reputation, trust policy and evaluator contracts on Arc Testnet.",
  contact: {
    name: "Veyra Team",
    url: "https://github.com/mioku50/Veyra",
  },
  license: {
    name: "Apache-2.0",
    url: "https://www.apache.org/licenses/LICENSE-2.0.html",
  },
};

spec.servers = [
  {
    url: "https://agent-commerce-six.vercel.app",
    description: "Veyra production server",
  },
  {
    url: "http://localhost:3000",
    description: "Local Development Server",
  },
];

/* Who may call what. The selection routes take a Machine API credential or the
   owner's session; the execution routes take the owner's session, as a cookie
   or a bearer token, or a wallet-signed request. An operation that answers 401
   must say so here, and must not be presented as anonymous. */
spec.components ??= {};
spec.components.securitySchemes = {
  ...(spec.components.securitySchemes ?? {}),
  ownerSession: {
    type: "apiKey",
    in: "cookie",
    name: "byoa_owner_session",
    description: "The owner-wallet session Veyra sets after a wallet sign-in on the site.",
  },
  ownerSessionBearer: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "Veyra owner session",
    description: "The same owner-wallet session token, sent as a bearer token.",
  },
  walletSignature: {
    type: "apiKey",
    in: "header",
    name: "X-Wallet-Signature",
    description:
      "A wallet-signed request: X-Wallet-Address, X-Wallet-Signature, X-Wallet-Timestamp (within 60 seconds) and X-Wallet-Nonce. The signature covers the method, path with query, body, audience, nonce and timestamp.",
  },
};

/** Credentials the counterparty-selection routes accept. */
const SELECTION_SECURITY = [{ bearerAuth: [] }, { ownerSession: [] }];
/** Credentials the execution routes accept. */
const EXECUTION_SECURITY = [{ ownerSession: [] }, { ownerSessionBearer: [] }, { walletSignature: [] }];

/* The account-free alternative, named on every 401 so that a buyer who reached
   a credentialed route is not left thinking it is the way to buy. */
const PUBLIC_SELECT_PATH = "/api/x402/v1/arc/select";
const unauthorized = (what: string) => ({
  description:
    `No valid credential. ${what} For an account-free, pay-per-call counterparty selection, use POST ${PUBLIC_SELECT_PATH} (paid in USDC on Arc mainnet; it selects and never pays or executes).`,
});
const SELECTION_401 = unauthorized("This route needs a Machine API credential or a verified owner-wallet session.");
const EXECUTION_401 = unauthorized("This route needs an owner-wallet session or a wallet-signed request.");

// Add Status endpoint
spec.paths["/api/status"] = {
  get: {
    summary: "Public Health & Network Status",
    description: "Reports the Arc mainnet Trust API and its prices, alongside the Arc Testnet contracts.",
    operationId: "getPublicStatus",
    security: [],
    responses: {
      "200": {
        description: "Operational status",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                status: { type: "string", example: "operational" },
                network: { type: "string", example: "eip155:5042" },
                chainId: { type: "integer", example: 5042 },
                trustApi: {
                  type: "object",
                  properties: {
                    network: { type: "string", example: "eip155:5042" },
                    chainId: { type: "integer", example: 5042 },
                    agentId: { type: "integer", nullable: true, example: 298 },
                    registration: { type: "string", format: "uri" },
                    openapi: { type: "string", example: "/openapi/veyra-arc-trust-api.json" },
                    products: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          path: { type: "string" },
                          priceUsdc: { type: "number" },
                        },
                      },
                    },
                  },
                },
                testnet: {
                  type: "object",
                  properties: {
                    network: { type: "string", example: "arc-testnet" },
                    chainId: { type: "integer", example: 5042002 },
                    services: { type: "array", items: { type: "string" } },
                  },
                },
                version: { type: "string", example: "0.3.0-beta.1" },
                timestamp: { type: "string", format: "date-time" },
              },
            },
          },
        },
      },
    },
  },
};

// Add Trust Gate Decisions
spec.paths["/api/trust/v1/decisions"] = {
  post: {
    summary: "Evaluate Trust Gate Decision",
    description: "Evaluates a pre-transaction policy check and issues an EIP-712 signed clearance ticket if approved (ALLOW / ALLOW_WITH_LIMITS / REQUIRE_EVALUATOR / REVIEW_REQUIRED / DENY).",
    operationId: "evaluateTrustDecision",
    security: [],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["subjectAgentId", "action", "requestedValueUsdc"],
            properties: {
              subjectAgentId: { type: "string", description: "Target Agent ID or counterparty identifier" },
              action: { type: "string", description: "Operation name or contract method", example: "erc8183_job_settlement" },
              requestedValueUsdc: { type: "number", description: "Value of the transaction in USDC", example: 5.0 },
              executorWallet: { type: "string", description: "Wallet executing the transaction on Arc Testnet", example: "0x0000000000000000000000000000000000000001" },
              targetContract: { type: "string", description: "Destination smart contract address on Arc" },
              metadata: { type: "object", description: "Optional transaction context metadata" },
            },
          },
        },
      },
    },
    responses: {
      "200": {
        description: "Trust decision with optional signed clearance ticket",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                decision: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    decision: { type: "string", enum: ["ALLOW", "ALLOW_WITH_LIMITS", "REQUIRE_EVALUATOR", "REVIEW_REQUIRED", "DENY"] },
                    reason: { type: "string" },
                    rulesTriggered: { type: "array", items: { type: "string" } },
                    confidence: { type: "string" },
                    createdAt: { type: "string", format: "date-time" },
                  },
                },
                clearance: {
                  type: "object",
                  description: "EIP-712 clearance message consumable by VeyraTrustGate contract",
                },
                signature: { type: "string", description: "EIP-712 signature over the clearance message" },
              },
            },
          },
        },
      },
      "400": { description: "Invalid input parameters" },
      "503": { description: "Trust decision service temporarily unavailable" },
    },
  },
};

// Add Counterparty Discovery
spec.paths["/api/trust/v1/counterparties/discover"] = {
  get: {
    summary: "Discover Eligible Counterparties",
    description: "Queries active and registered counterparties on Arc Testnet matching service capabilities or tags.",
    operationId: "discoverCounterparties",
    security: SELECTION_SECURITY,
    parameters: [
      {
        name: "capability",
        in: "query",
        required: false,
        schema: { type: "string" },
        description: "Filter by capability or workflow type",
      },
      {
        name: "minReputation",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 0, maximum: 100 },
        description: "Minimum trust score threshold",
      },
    ],
    responses: {
      "401": SELECTION_401,
      "200": {
        description: "List of matching counterparties",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                counterparties: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      agentId: { type: "string" },
                      name: { type: "string" },
                      walletAddress: { type: "string" },
                      reputationScore: { type: "integer" },
                      capabilities: { type: "array", items: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

// Add Counterparty Selection
spec.paths["/api/trust/v1/counterparties/select"] = {
  post: {
    summary: "Select Optimal Counterparty",
    description: "Evaluates and ranks candidate counterparties using multi-criteria optimization across reputation, execution reliability, latency, and budget constraints.",
    operationId: "selectCounterparty",
    security: SELECTION_SECURITY,
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["candidates"],
            properties: {
              taskType: { type: "string", example: "github_due_diligence" },
              budgetUsdc: { type: "number", example: 10.0 },
              minConfidence: { type: "string", example: "Medium" },
              candidates: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    agentId: { type: "string" },
                    wallet: { type: "string" },
                    quotedPriceUsdc: { type: "number" },
                  },
                },
              },
            },
          },
        },
      },
    },
    responses: {
      "401": SELECTION_401,
      "200": {
        description: "Selection ranking and recommendation",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                selectionId: { type: "string" },
                selectedAgentId: { type: "string" },
                selectedCandidate: { type: "object" },
                rankings: { type: "array", items: { type: "object" } },
                selectionScore: { type: "number" },
                rationale: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
};

// Add Selection Retrieval
spec.paths["/api/trust/v1/selections/{selectionId}"] = {
  get: {
    summary: "Retrieve Selection Result",
    description: "Retrieves a previously computed counterparty selection by ID, including ranking details and proof hashes.",
    operationId: "getSelectionResult",
    security: SELECTION_SECURITY,
    parameters: [
      {
        name: "selectionId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      "401": SELECTION_401,
      "200": {
        description: "Saved selection result",
      },
      "404": {
        description: "Selection not found",
      },
    },
  },
};

// Add Selection Clearance
spec.paths["/api/trust/v1/selections/{selectionId}/clearance"] = {
  post: {
    summary: "Get Signed Trust Clearance for Selection",
    description: "Generates an EIP-712 signed clearance ticket for the chosen candidate in a selection result, allowing onchain execution.",
    operationId: "getSelectionClearance",
    security: SELECTION_SECURITY,
    parameters: [
      {
        name: "selectionId",
        in: "path",
        required: true,
        schema: { type: "string" },
      },
    ],
    responses: {
      "401": SELECTION_401,
      "200": {
        description: "Signed clearance ticket",
      },
      "400": { description: "Selection is not executable" },
      "404": { description: "Selection not found" },
    },
  },
};

// Add Execution Mandates
spec.paths["/api/execution/v1/mandates"] = {
  post: {
    summary: "Create Execution Mandate Challenge",
    description: "Creates an EIP-712 execution mandate message challenge with spending caps and policy rules.",
    operationId: "createExecutionMandate",
    security: [],
    responses: {
      "200": { description: "Mandate EIP-712 payload ready for signing" },
    },
  },
  get: {
    summary: "List Execution Mandates by Owner",
    description: "Returns active and historical execution mandates for a given owner wallet.",
    operationId: "listExecutionMandates",
    security: EXECUTION_SECURITY,
    parameters: [
      { name: "ownerWallet", in: "query", required: true, schema: { type: "string" } },
    ],
    responses: {
      "401": EXECUTION_401,
      "200": { description: "List of mandates" },
    },
  },
};

spec.paths["/api/execution/v1/mandates/{mandateId}/activate"] = {
  post: {
    summary: "Activate Signed Execution Mandate",
    description: "Validates the EIP-712 signature against the owner wallet and activates the mandate.",
    operationId: "activateExecutionMandate",
    security: [],
    parameters: [
      { name: "mandateId", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "200": { description: "Mandate activated" },
      "401": { description: "Signature verification failed" },
    },
  },
};

spec.paths["/api/execution/v1/prepare"] = {
  post: {
    summary: "Prepare Execution Intent",
    description: "Preflights selection and policy checks, issues clearance, and prepares rail payload without committing funds.",
    operationId: "prepareExecution",
    security: EXECUTION_SECURITY,
    responses: {
      "401": EXECUTION_401,
      "200": { description: "Prepared execution payload" },
      "422": { description: "Preflight revalidation failed" },
    },
  },
};

spec.paths["/api/execution/v1/{executionId}/execute"] = {
  post: {
    summary: "Execute Prepared Intent",
    description: "Executes a prepared intent across ERC-8183 or x402, ingests reputation evidence, and updates state.",
    operationId: "executePreparedIntent",
    security: EXECUTION_SECURITY,
    parameters: [
      { name: "executionId", in: "path", required: true, schema: { type: "string" } },
    ],
    responses: {
      "401": EXECUTION_401,
      "200": { description: "Execution result" },
      "422": { description: "Budget or preflight rejected" },
    },
  },
};

spec.paths["/api/execution/v1/autopilot"] = {
  post: {
    summary: "Run Autonomous Autopilot Execution",
    description: "Discovers counterparty, selects winner, preflights, and executes under an active mandate.",
    operationId: "runAutopilotExecution",
    security: EXECUTION_SECURITY,
    responses: {
      "401": EXECUTION_401,
      "200": { description: "Execution result" },
      "503": { description: "Autopilot disabled" },
    },
  },
};

/* A pure computation over the request body: it reads no account and answers
   no 401, so it is not presented as needing the global credential. */
if (spec.paths["/api/erc8183/v1/deliverables/prepare"]?.post) {
  spec.paths["/api/erc8183/v1/deliverables/prepare"].post.security = [];
}

/* Every operation that needs a credential, declared or inherited from the
   document's global security, answers 401 without one, and says so. */
for (const item of Object.values(spec.paths) as Array<Record<string, any>>) {
  if ("$ref" in item) continue;
  for (const operation of Object.values(item)) {
    if (!operation || typeof operation !== "object" || !operation.responses) continue;
    const security = operation.security ?? spec.security ?? [];
    if (security.length > 0 && !operation.responses["401"]) {
      operation.responses["401"] = { $ref: "#/components/responses/Unauthorized" };
    }
  }
}

// These Path Items are defined in the canonical Arc Trust API document.
for (const path of Object.keys(arcTrustApiOpenApi().paths)) {
  const pointer = path.replaceAll("~", "~0").replaceAll("/", "~1");
  spec.paths[path] = { $ref: `/openapi/veyra-arc-trust-api.json#/paths/${pointer}` };
}

const formatted = JSON.stringify(spec, null, 2) + "\n";

writeFileSync(canonicalPath, formatted, "utf8");

console.log("[rebrand-openapi] updated veyra-agent-api-v1.json");
