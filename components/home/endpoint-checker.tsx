"use client";

/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import Link from "next/link";
import { EXAMPLE_RESOURCE } from "@/components/instrument/integration-snippets";
import { NoAnswerPanel } from "@/components/instrument/no-answer-panel";
import { resultScrollBehavior } from "@/components/instrument/motion";
import {
  EMPTY_URL_PROMPT,
  EMPTY_URL_USE_EXAMPLE,
  MEASURING_LINE,
  METHOD_AUTO_LABEL,
  friendlyVerdictError,
  methodHint,
  noPayableChallengeAdvice,
} from "@/components/instrument/plain-language";
import { ReadoutPanel } from "@/components/instrument/readout-panel";
import { SectionHeader } from "@/components/instrument/section-header";
import { readVerdictView, type VerdictView } from "@/components/instrument/verdict-view";

type MethodChoice = "" | "GET" | "POST";

/** One finished check: the response as the readout reads it, and what the
 *  form asked with. */
type CheckOutcome = {
  id: number;
  view: VerdictView;
  budgetUsdc: number;
  method: MethodChoice;
};

type CheckState = {
  outcome: CheckOutcome | null;
  pending: boolean;
  publish: (outcome: CheckOutcome | null) => void;
  setPending: (pending: boolean) => void;
};

const CheckContext = createContext<CheckState | null>(null);

/**
 * Holds the latest check, so the form can sit in the hero while the readout
 * renders full width further down (CheckReadoutSlot). Without a session the
 * form renders its result directly below itself.
 */
export function CheckSession({ children }: { children: ReactNode }) {
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <CheckContext.Provider value={{ outcome, pending, publish: setOutcome, setPending }}>
      {children}
    </CheckContext.Provider>
  );
}

const DEFAULT_BUDGET_USDC = 1;

/** A non-empty value the API would refuse. An empty field is not an error
 *  message of its own: the form offers the example instead (see onSubmit). */
function clientUrlError(value: string, maxBudget: number): string | null {
  const invalid = friendlyVerdictError("resource_not_a_url", null, maxBudget, EXAMPLE_RESOURCE);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return invalid;
  }
  if (parsed.protocol !== "https:") {
    return friendlyVerdictError("resource_scheme_unsupported", null, maxBudget, EXAMPLE_RESOURCE);
  }
  // Credentials in a pasted URL would be sent to the endpoint and land in the
  // public check history; refuse them before anything leaves the browser.
  if (parsed.username || parsed.password) {
    return friendlyVerdictError("resource_credentials_unsupported", null, maxBudget, EXAMPLE_RESOURCE);
  }
  return null;
}

/**
 * The free check form: target URL, method (Auto tries the other method when
 * the first finds no Arc offer), budget. It
 * POSTs to /api/x402/v1/verdict and hands the raw status and body to
 * readVerdictView; nothing here reads the policy label or the prose.
 *
 * The URL field starts empty and stays empty until the visitor types or asks
 * for the example. Nothing here runs the example on its own: a check is a
 * request someone chose to make, and the adoption counts rely on that.
 */
export function EndpointChecker({ maxBudget }: { maxBudget: number }) {
  const session = useContext(CheckContext);
  const urlId = useId();
  const methodId = useId();
  const methodLabelId = useId();
  const methodHintId = useId();
  const budgetId = useId();
  const hintId = useId();
  const errorId = useId();

  const [resource, setResource] = useState("");
  const [method, setMethod] = useState<MethodChoice>("");
  const [budget, setBudget] = useState("");
  const [localPending, setLocalPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The field the error is about: it alone is marked invalid and described by the error. */
  const [errorField, setErrorField] = useState<"url" | "budget" | null>(null);
  /** Run was pressed with an empty URL field. */
  const [missingUrl, setMissingUrl] = useState(false);
  const [localOutcome, setLocalOutcome] = useState<CheckOutcome | null>(null);
  const sequence = useRef(0);
  const urlRef = useRef<HTMLInputElement>(null);
  const budgetRef = useRef<HTMLInputElement>(null);
  const urlInvalid = missingUrl || (error !== null && errorField === "url");
  const budgetInvalid = error !== null && errorField === "budget";

  const pending = session ? session.pending : localPending;
  const publish = session ? session.publish : setLocalOutcome;
  const setPending = session ? session.setPending : setLocalPending;

  /** Fill the field with the example. It never submits. */
  function fillExample() {
    setResource(EXAMPLE_RESOURCE);
    setMethod("");
    setError(null);
    setErrorField(null);
    setMissingUrl(false);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const trimmed = resource.trim();
    setError(null);
    setErrorField(null);
    setMissingUrl(false);

    if (!trimmed) {
      setMissingUrl(true);
      urlRef.current?.focus();
      return;
    }

    const urlError = clientUrlError(trimmed, maxBudget);
    if (urlError) {
      setError(urlError);
      setErrorField("url");
      urlRef.current?.focus();
      return;
    }

    let budgetUsdc: number | undefined;
    if (budget.trim()) {
      const parsedBudget = Number(budget);
      if (!Number.isFinite(parsedBudget) || parsedBudget <= 0 || parsedBudget > maxBudget) {
        setError(friendlyVerdictError("budget_invalid", null, maxBudget, EXAMPLE_RESOURCE));
        setErrorField("budget");
        budgetRef.current?.focus();
        return;
      }
      budgetUsdc = parsedBudget;
    }

    const requestBody: { resource: string; method?: "GET" | "POST"; budgetUsdc?: number } = { resource: trimmed };
    if (method) requestBody.method = method;
    if (budgetUsdc !== undefined) requestBody.budgetUsdc = budgetUsdc;

    publish(null);
    setPending(true);
    let status = 0;
    let body: unknown = null;
    try {
      const response = await fetch("/api/x402/v1/verdict", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Veyra-Source": "web",
        },
        body: JSON.stringify(requestBody),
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
    publish({
      id: sequence.current,
      view: readVerdictView(status, body),
      budgetUsdc: budgetUsdc ?? DEFAULT_BUDGET_USDC,
      method,
    });
  }

  return (
    <>
      <form className="ins-panel ins-checkform" onSubmit={onSubmit} noValidate aria-label="Run a preflight check">
        <div className="ins-pbar">
          <span>Input</span>
          <span>POST /api/x402/v1/verdict</span>
        </div>
        <div className="ins-form">
          <label className="ins-f ins-f-url" htmlFor={urlId}>
            <span className="ins-label">Target URL</span>
            <input
              ref={urlRef}
              id={urlId}
              name="resource"
              type="url"
              inputMode="url"
              value={resource}
              onChange={(event) => {
                setResource(event.target.value);
                if (missingUrl) setMissingUrl(false);
              }}
              placeholder={`e.g. ${EXAMPLE_RESOURCE}`}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={urlInvalid ? true : undefined}
              aria-describedby={urlInvalid ? errorId : undefined}
            />
          </label>
          <label className="ins-f" htmlFor={methodId}>
            <span className="ins-label" id={methodLabelId}>
              Method
            </span>
            <span className="ins-f-select">
              {/* Named by the label text alone; the hint below is its description. */}
              <select
                id={methodId}
                name="method"
                value={method}
                onChange={(event) => setMethod(event.target.value as MethodChoice)}
                aria-labelledby={methodLabelId}
                aria-describedby={methodHintId}
              >
                <option value="">{METHOD_AUTO_LABEL}</option>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
              </select>
              <svg className="ins-chev" width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">
                <path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </span>
            <span className="ins-f-hint" id={methodHintId}>
              {methodHint(method)}
            </span>
          </label>
          <label className="ins-f" htmlFor={budgetId}>
            <span className="ins-label">Budget, USDC</span>
            <input
              ref={budgetRef}
              id={budgetId}
              name="budgetUsdc"
              type="text"
              inputMode="decimal"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              placeholder={`e.g. ${DEFAULT_BUDGET_USDC.toFixed(2)}`}
              autoComplete="off"
              aria-invalid={budgetInvalid ? true : undefined}
              aria-describedby={budgetInvalid ? `${hintId} ${errorId}` : hintId}
            />
            <span className="ins-f-hint" id={hintId}>
              default {DEFAULT_BUDGET_USDC} · max {maxBudget}
            </span>
          </label>
          <div className="ins-f ins-f-static">
            <span className="ins-label">Network</span>
            <span className="ins-f-value">eip155:5042</span>
            <span className="ins-f-hint">Arc Mainnet only</span>
          </div>
        </div>
        {missingUrl ? (
          <p role="alert" id={errorId} className="ins-form-error ins-form-prompt">
            {EMPTY_URL_PROMPT}{" "}
            <button
              type="button"
              className="ins-try-btn"
              onClick={() => {
                fillExample();
                urlRef.current?.focus();
              }}
            >
              {EMPTY_URL_USE_EXAMPLE}
            </button>
            .
          </p>
        ) : error ? (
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
      <p className="ins-try">
        Try{" "}
        <button
          type="button"
          className="ins-try-btn"
          onClick={fillExample}
        >
          {EXAMPLE_RESOURCE.replace(/^https:\/\//, "")}
        </button>
        , or any URL from the{" "}
        <Link className="ins-link ins-tap" href="/check">
          Arc index
        </Link>
      </p>
      {session ? null : <CheckOutcomeView outcome={localOutcome} pending={localPending} maxBudget={maxBudget} />}
    </>
  );
}

/**
 * Where a live check renders when the form sits in a session. Until the first
 * check it renders its children (the expired example), so the page never
 * shows an empty slot. A live readout gets its own section heading, so the
 * outline stays h1 → h2 → h3 when the example's heading is replaced.
 */
export function CheckReadoutSlot({ maxBudget, children }: { maxBudget: number; children?: ReactNode }) {
  const session = useContext(CheckContext);
  if (!session || (!session.outcome && !session.pending)) return <>{children}</>;
  return (
    <div className="ins-live-readout" data-scroll-anchor="">
      <SectionHeader
        n="02"
        id="readout-heading"
        title="Your readout"
        meta={session.pending ? "measuring · no payment header" : "live check · run it again right before you pay"}
      />
      <CheckOutcomeView outcome={session.outcome} pending={session.pending} maxBudget={maxBudget} />
    </div>
  );
}

function CheckOutcomeView({ outcome, pending, maxBudget }: { outcome: CheckOutcome | null; pending: boolean; maxBudget: number }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const outcomeId = outcome?.id ?? null;

  useEffect(() => {
    if (outcomeId === null) return;
    const heading = headingRef.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    // The section heading above the readout when there is one, else the readout.
    const target = heading.closest("[data-scroll-anchor]") ?? heading.closest("article");
    target?.scrollIntoView({ block: "start", behavior: resultScrollBehavior() });
  }, [outcomeId]);

  return (
    <div className="ins-outcome" aria-live="polite" aria-busy={pending}>
      {pending ? (
        <p className="ins-measuring ins-label" role="status">
          {MEASURING_LINE}
        </p>
      ) : null}
      {outcome ? <OutcomeBody outcome={outcome} maxBudget={maxBudget} headingRef={headingRef} /> : null}
    </div>
  );
}

function OutcomeBody({
  outcome,
  maxBudget,
  headingRef,
}: {
  outcome: CheckOutcome;
  maxBudget: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const { view } = outcome;
  if (view.kind === "no_answer") {
    const extra = view.code === "no_payable_challenge" ? noPayableChallengeAdvice(outcome.method) : null;
    return (
      <NoAnswerPanel view={view} maxBudget={maxBudget} exampleUrl={EXAMPLE_RESOURCE} extra={extra} headingRef={headingRef} />
    );
  }
  return (
    <>
      <ReadoutPanel
        view={view}
        budgetUsdc={outcome.budgetUsdc}
        idPrefix={`live-${outcome.id}`}
        headingRef={headingRef}
        requestedMethod={outcome.method}
      />
      {view.refusal?.code === "no_payable_challenge" ? (
        <p className="ins-legend">{noPayableChallengeAdvice(outcome.method)}</p>
      ) : null}
    </>
  );
}
