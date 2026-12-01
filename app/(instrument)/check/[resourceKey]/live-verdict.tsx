"use client";

/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleAllowlistCard } from "@/components/check/circle-allowlist-card";
import { resultScrollBehavior } from "@/components/instrument/motion";
import { NoAnswerPanel } from "@/components/instrument/no-answer-panel";
import { MEASURING_LINE } from "@/components/instrument/plain-language";
import { ReadoutPanel } from "@/components/instrument/readout-panel";
import { readVerdictView, type VerdictView } from "@/components/instrument/verdict-view";

type Props = {
  resource: string;
  method: "GET" | "POST";
  listedPrice: string;
  maxBudget: number;
};

type Outcome = { id: number; view: VerdictView; budgetUsdc: number };

/**
 * The live preflight for one indexed listing. It sends the listing's exact
 * resource and method, hands the raw status and body to readVerdictView and
 * renders the same readout as the home page: PASS or BLOCK from
 * preflight.result, a refusal with preflight as a BLOCK, anything else as
 * "No answer". The policy label and the prose summary are never read.
 */
export function LiveVerdictForm({ resource, method, listedPrice, maxBudget }: Props) {
  const budgetId = useId();
  const hintId = useId();
  const errorId = useId();
  const listedAmount = Number(listedPrice);
  const [budget, setBudget] = useState(
    listedAmount > maxBudget ? String(maxBudget) : listedAmount > 0 ? listedPrice : "",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const sequence = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const outcomeId = outcome?.id ?? null;

  useEffect(() => {
    if (outcomeId === null) return;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.closest("article")?.scrollIntoView({ block: "start", behavior: resultScrollBehavior() });
  }, [outcomeId]);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const budgetUsdc = Number(budget);
    setError(null);
    if (!budget.trim() || !Number.isFinite(budgetUsdc) || budgetUsdc <= 0 || budgetUsdc > maxBudget) {
      setError(`Enter a budget greater than 0 and at most ${maxBudget} USDC.`);
      return;
    }
    setOutcome(null);
    setPending(true);
    let status = 0;
    let body: unknown = null;
    try {
      const response = await fetch("/api/x402/v1/verdict", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Veyra-Source": "web" },
        body: JSON.stringify({ resource, method, budgetUsdc }),
        signal: AbortSignal.timeout(25_000),
      });
      status = response.status;
      try {
        body = await response.json();
      } catch {
        // A body that is not JSON (a platform error page, a checkpoint) is no answer.
        status = response.ok ? 0 : response.status;
        body = null;
      }
    } catch {
      status = 0;
      body = null;
    } finally {
      setPending(false);
    }
    sequence.current += 1;
    setOutcome({ id: sequence.current, view: readVerdictView(status, body), budgetUsdc });
  }

  const view = outcome?.view ?? null;
  const allowlistPayee =
    view && view.kind === "verdict" && view.result === "pass" ? (view.offer?.payTo ?? view.payTo) : null;
  const methodNote = `This listing is indexed as ${method}, so only ${method} was tried.`;

  return (
    <div className="ins-livecheck">
      <form className="ins-panel ins-checkform" onSubmit={check} noValidate aria-label="Run a live preflight for this listing">
        <div className="ins-pbar">
          <span>Live preflight · free</span>
          <span>{method} · eip155:5042</span>
        </div>
        <div className="ins-form ins-form-live">
          <label className="ins-f" htmlFor={budgetId}>
            <span className="ins-label">Budget, USDC</span>
            <input
              id={budgetId}
              type="text"
              inputMode="decimal"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              disabled={pending}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            />
            <span className="ins-f-hint" id={hintId}>
              max {maxBudget}
            </span>
          </label>
          <div className="ins-f ins-f-static">
            <span className="ins-label">Listed price</span>
            <span className="ins-f-value">{listedAmount > 0 ? `${listedPrice} USDC` : "0 / per request"}</span>
            <span className="ins-f-hint">from the catalogue</span>
          </div>
        </div>
        {error ? (
          <p role="alert" id={errorId} className="ins-form-error">
            {error}
          </p>
        ) : null}
        <div className="ins-runrow">
          <span className="ins-label">No payment header is sent. Nothing is signed.</span>
          <button className="ins-btn" type="submit" disabled={pending} aria-busy={pending}>
            {pending ? "Measuring…" : "Run preflight →"}
          </button>
        </div>
      </form>
      <div className="ins-outcome" aria-live="polite" aria-busy={pending}>
        {pending ? (
          <p className="ins-measuring ins-label" role="status">
            {MEASURING_LINE}
          </p>
        ) : null}
        {view && outcome ? (
          view.kind === "no_answer" ? (
            <NoAnswerPanel
              view={view}
              maxBudget={maxBudget}
              exampleUrl={resource}
              extra={view.code === "no_payable_challenge" ? methodNote : null}
              headingRef={headingRef}
            />
          ) : (
            <>
              <ReadoutPanel view={view} budgetUsdc={outcome.budgetUsdc} idPrefix={`listing-${outcome.id}`} headingRef={headingRef} />
              {view.refusal?.code === "no_payable_challenge" ? <p className="ins-legend">{methodNote}</p> : null}
            </>
          )
        ) : null}
        {allowlistPayee ? <CircleAllowlistCard payToAddresses={[allowlistPayee]} /> : null}
      </div>
    </div>
  );
}
