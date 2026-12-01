/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Ref } from "react";
import { Breakable } from "./breakable";
import { Fold } from "./fold";
import { NotesLink } from "./notes-link";
import { formatUsdc6, formatUtcClock, formatUtcSecond, shortHex } from "./format";
import {
  LEGACY_EXAMPLE_NOTE,
  LEGEND,
  PASS_DOES_NOT_MEAN,
  PROBED_AS_GIVEN,
  STATUS_LABEL,
  headline,
  humanise,
  measurementRows,
  nextSteps,
  observationsLine,
  reasonLabel,
  referenceSourceLabel,
  targetLine,
  trippedCodes,
  verdictSentences,
  type MeasurementRow,
} from "./plain-language";
import { StampTally } from "./stamp";
import type { ConditionView, ReadoutView, SignalView } from "./verdict-view";

type ReadoutPanelProps = {
  view: ReadoutView;
  /** The budget the caller asked with, used when the response does not echo it. */
  budgetUsdc: number | null;
  /** A saved example: tagged EXPIRED and never shown as a live answer. */
  isExample?: boolean;
  /** When the example was captured from production. */
  capturedAt?: string | null;
  /** Id prefix, so two readouts on one page keep unique anchors. */
  idPrefix?: string;
  /** Rendered after a live check: the heading takes focus. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The method the form asked with ("" for Auto), when the readout follows a form. */
  requestedMethod?: "" | "GET" | "POST" | null;
};

/**
 * The readout of one preflight: faceplate, target, the stamp and its tally,
 * the plain-words headline, the measurement rows, the block-condition grid,
 * notes, evidence and the Next row. It keys strictly off preflight.result
 * through ReadoutView; the policy label and the prose summary are not part
 * of the view at all.
 */
export function ReadoutPanel({
  view,
  budgetUsdc,
  isExample = false,
  capturedAt = null,
  idPrefix = "readout",
  headingRef,
  requestedMethod = null,
}: ReadoutPanelProps) {
  const budget = view.budgetUsdc ?? budgetUsdc;
  const target = targetLine(view);
  const rows = measurementRows(view, budget, requestedMethod);
  const tripped = trippedCodes(view);
  const issued = formatUtcSecond(view.issuedAt ?? view.evaluatedAt);
  const expiry = formatUtcClock(view.expiresAt);
  const expired = isExample;
  const notesId = `${idPrefix}-notes`;
  const headingId = `${idPrefix}-headline`;

  return (
    <article
      className={`ins-panel ins-readout ins-readout-${view.result}`}
      aria-labelledby={headingId}
      data-result={view.result}
      data-kind={view.kind}
    >
      <div className="ins-ro-head">
        <div>
          {isExample ? <span className="ins-tag">Expired</span> : null}
          {view.kind === "refusal" ? <span className="ins-tag">Refusal</span> : null}
          <span>{isExample ? "Example readout " : view.kind === "refusal" ? "HTTP " : "Readout "}</span>
          {view.kind === "refusal" ? `${view.httpStatus} · ${view.refusal?.code ?? ""}` : view.verdictVersion ?? "verdict"}
          {view.kind !== "refusal" && view.policyVersion ? (
            <>
              <span> · policy </span>
              {view.policyVersion}
            </>
          ) : null}
        </div>
        <div>
          {issued ? (
            <>
              <span>{view.kind === "refusal" ? "Evaluated " : "Issued "}</span>
              {issued}
            </>
          ) : (
            <span>Time not reported</span>
          )}
          {expiry ? (
            <>
              <span> · {expired ? "expired" : "expires"} </span>
              {expiry}
            </>
          ) : null}
          {view.signed !== true ? <span> · unsigned</span> : null}
          {isExample && formatUtcSecond(capturedAt) ? (
            <>
              <span> · captured </span>
              {formatUtcSecond(capturedAt)}
            </>
          ) : null}
        </div>
      </div>

      <div className="ins-target">
        <div className="ins-anywhere">
          {view.method ? <span className="ins-method">{view.method}</span> : null}
          {target.url ?? "Resource not reported"}
          {target.filedUnder ? (
            <span className="ins-target-note">
              {PROBED_AS_GIVEN} {target.filedUnder}
            </span>
          ) : null}
        </div>
        <div>
          <span className="ins-label">Budget</span> {budget !== null ? `${formatUsdc6(budget)} USDC` : "not reported"}
        </div>
      </div>

      {isExample && view.checksSource === "legacy" ? (
        <p className="ins-legacy-note" role="note">
          {LEGACY_EXAMPLE_NOTE}
        </p>
      ) : null}

      <div className="ins-ro-grid">
        <div className="ins-verdict">
          <div className="ins-label ins-verdict-cap">Preflight result</div>
          <StampTally result={view.result} tripped={view.summary.tripped} total={view.summary.total} />
          <h3 id={headingId} ref={headingRef} tabIndex={-1} className="ins-headline">
            {headline(view)}
          </h3>
          {tripped.length > 0 ? (
            <p className="ins-tripped-codes">
              {tripped.map((code) => (
                <code key={code}>{code}</code>
              ))}
            </p>
          ) : null}
          {verdictSentences(view).map((sentence) => (
            <p key={sentence} className="ins-verdict-line">
              {sentence}
            </p>
          ))}
          <dl className="ins-tally">
            <div>
              <dt className="ins-label">Evaluated</dt>
              <dd>
                {view.summary.clear + view.summary.tripped} / {view.summary.total}
                <span className="ins-label ins-dd-sub">{view.summary.notReported} not reported</span>
              </dd>
            </div>
            <div>
              <dt className="ins-label">Notes</dt>
              <dd>
                {view.notes.length}
                <span className="ins-label ins-dd-sub">non-blocking</span>
              </dd>
            </div>
          </dl>
          <PassDoesNotMean />
        </div>

        <div className="ins-meas">
          <MeasurementList rows={rows} notesId={notesId} />
          <Fold
            summary={
              <>
                Block conditions · <b>{view.summary.tripped} tripped</b> · {view.summary.clear + view.summary.tripped}{" "}
                evaluated · {view.summary.notReported} not reported
              </>
            }
          >
            <ConditionGrid checks={view.checks} />
            {view.checksSource === "legacy" ? (
              <p className="ins-legend">
                This response does not list its checks, so only blocking codes and the overall result are shown.
              </p>
            ) : null}
          </Fold>
          <Fold
            id={notesId}
            summary={
              <>
                Notes · <b>{view.notes.length} non-blocking</b>
              </>
            }
          >
            <NotesList notes={view.notes} />
          </Fold>
          {view.evidence ? (
            <Fold
              summary={
                <>
                  Evidence · <b>coverage {view.evidence.coverage ?? "—"}%</b> ·{" "}
                  {observationsLine(view.evidence.observations, issued)}
                </>
              }
            >
              <EvidenceBar evidence={view.evidence} issued={issued} />
            </Fold>
          ) : null}
        </div>
      </div>

      <NextSteps view={view} expiry={expiry} expired={expired} />
    </article>
  );
}

export function PassDoesNotMean() {
  return (
    <div className="ins-notmean">
      <div className="ins-label">What PASS does not mean</div>
      <ul>
        {PASS_DOES_NOT_MEAN.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/** A <ul> of labelled rows. On desktop it reads as four columns under an
 *  aria-hidden header and the <dt> labels are for screen readers; on a phone
 *  each row is a card with a visible "Compared with" label. */
export function MeasurementList({ rows, notesId }: { rows: MeasurementRow[]; notesId: string }) {
  return (
    <ul className="ins-mt" aria-label="Measurements">
      <li className="ins-mt-hd" aria-hidden="true">
        <span className="ins-label">Field</span>
        <span className="ins-label">Measured live</span>
        <span className="ins-label">Compared with</span>
        <span className="ins-label">Result</span>
      </li>
      {rows.map((row) => (
        <li key={row.key} data-row={row.key}>
          <h4>{row.field}</h4>
          <dl>
            <div className="ins-mt-v">
              <dt>Measured live</dt>
              <dd className={row.key === "payee" ? "ins-anywhere" : undefined}>
                {row.measured}
                {row.measuredSub ? (
                  <span className="ins-mt-sub">
                    {row.linksNotes ? (
                      <>
                        {row.measuredSub.replace(/, see notes$/, ", ")}
                        <NotesLink notesId={notesId} />
                      </>
                    ) : (
                      row.measuredSub
                    )}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="ins-mt-ref">
              <dt>Compared with</dt>
              <dd>
                {row.compared}
                {row.comparedSub ? <span className="ins-mt-sub ins-anywhere">{row.comparedSub}</span> : null}
              </dd>
            </div>
            <div className="ins-mt-r">
              <dt>Result</dt>
              <dd className={`ins-tone-${row.tone}`}>{row.result}</dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function conditionTitle(check: ConditionView): string | undefined {
  const parts = [check.detail];
  if (check.measured !== null) parts.push(`measured ${check.measured}`);
  if (check.reference) parts.push(`${referenceSourceLabel(check.reference.source)} ${check.reference.value}`);
  const text = parts.filter(Boolean).join(" · ");
  return text || undefined;
}

/** One cell per block condition, in the API's order: clear, tripped, or not
 *  reported (hatched, with the reason). */
export function ConditionGrid({ checks }: { checks: ConditionView[] }) {
  return (
    <>
      <ul className="ins-cgrid" aria-label={`Block conditions, ${checks.length} in total`}>
        {checks.map((check) => (
          <li key={check.code} className={`ins-c-${check.status}`} title={conditionTitle(check)}>
            <span className="ins-c-code">
              <Breakable text={check.code} />
            </span>
            <b>{STATUS_LABEL[check.status]}</b>
            {check.status === "not_reported" ? <span className="ins-c-reason">{reasonLabel(check.reason)}</span> : null}
          </li>
        ))}
      </ul>
      <p className="ins-legend">
        <b className="ins-tone-ok">Clear</b>: {LEGEND.clear} <b className="ins-tone-tripped">Tripped</b>: {LEGEND.tripped}{" "}
        <b className="ins-tone-not_reported">Not reported</b>: {LEGEND.not_reported}
      </p>
    </>
  );
}

export function NotesList({ notes }: { notes: SignalView[] }) {
  if (notes.length === 0) return <p className="ins-legend">No notes on this check.</p>;
  return (
    <ul className="ins-notes">
      {notes.map((note) => (
        <li key={`${note.code}:${note.detail}`} className="ins-note">
          <code>{note.code}</code>
          {note.detail}
        </li>
      ))}
    </ul>
  );
}

export function EvidenceBar({
  evidence,
  issued = null,
}: {
  evidence: NonNullable<ReadoutView["evidence"]>;
  /** When the readout was issued: the time the observation count is "as of". */
  issued?: string | null;
}) {
  const coverage = evidence.coverage === null ? null : Math.max(0, Math.min(100, evidence.coverage));
  return (
    <div className="ins-ev">
      <span className="ins-label">Coverage {coverage ?? "—"}%</span>
      <div className="ins-bar" role="img" aria-label={`Evidence coverage ${coverage ?? "not reported"} percent`}>
        <i style={{ width: `${coverage ?? 0}%` }} />
      </div>
      <span className="ins-label">{observationsLine(evidence.observations, issued)}</span>
      <div className="ins-dims">
        Observed: {evidence.observed.length > 0 ? evidence.observed.map(humanise).join(", ") : "none"}
        <br />
        <span className="ins-dims-missing">
          Not yet observed: {evidence.missing.length > 0 ? evidence.missing.map(humanise).join(", ") : "none"}
        </span>
      </div>
    </div>
  );
}

export function NextSteps({ view, expiry, expired }: { view: ReadoutView; expiry: string | null; expired: boolean }) {
  const steps = nextSteps(view, expiry, expired);
  return (
    <div className="ins-next">
      {steps.map((step, index) => (
        <div key={step.label}>
          <span className="ins-label">{step.label}</span>
          <b>{step.title}</b>
          {step.body}
          {index === 2 && view.evidenceHash ? (
            <>
              {" "}
              Evidence hash{" "}
              <span className="ins-mono" title={view.evidenceHash}>
                {shortHex(view.evidenceHash)}
              </span>
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}
