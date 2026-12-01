/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import examplePass from "./fixtures/example-pass.json";
import exampleBlock from "./fixtures/example-block.json";
import { readVerdictView, type ReadoutView } from "./verdict-view";

/**
 * The two example readouts on the home page. Each is a raw production
 * response to POST /api/x402/v1/verdict (sent with Sec-GPC: 1), stored with
 * the time it was captured and the request that produced it. They are always
 * shown as EXPIRED with their issue time; they are never a live answer.
 *
 * To refresh them, capture the same two requests again (budget 1 and 0.01)
 * from production and replace the "body" and "capturedAt" fields.
 */

export type StoredExample = {
  capturedAt: string;
  budgetUsdc: number;
  resource: string;
  view: ReadoutView;
};

type Fixture = { capturedAt: string; request: { resource: string; budgetUsdc: number }; status: number; body: unknown };

export function readStoredExample(fixture: Fixture): StoredExample {
  const view = readVerdictView(fixture.status, fixture.body);
  if (view.kind === "no_answer") throw new Error("a stored example must be a verdict or a refusal, not a missing answer");
  return {
    capturedAt: fixture.capturedAt,
    budgetUsdc: fixture.request.budgetUsdc,
    resource: fixture.request.resource,
    view,
  };
}

export const EXAMPLE_PASS = readStoredExample(examplePass as Fixture);
export const EXAMPLE_BLOCK = readStoredExample(exampleBlock as Fixture);
