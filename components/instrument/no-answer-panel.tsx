/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Ref } from "react";
import { noAnswerCopy } from "./plain-language";
import type { NoAnswerView } from "./verdict-view";

/** Shown when Veyra gave no preflight result: an input error, a rate limit,
 *  Veyra unavailable, or a response without preflight. It has no stamp and
 *  no tally, because it is not a verdict. */
export function NoAnswerPanel({
  view,
  maxBudget,
  exampleUrl,
  extra,
  headingRef,
}: {
  view: NoAnswerView;
  maxBudget: number;
  exampleUrl: string;
  extra?: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const copy = noAnswerCopy(view, maxBudget, exampleUrl);
  return (
    <article className="ins-panel ins-noanswer" aria-labelledby="no-answer-headline" data-kind="no_answer">
      <div className="ins-ro-head">
        <div>
          <span className="ins-tag">No answer</span>
          <span>{view.httpStatus > 0 ? `HTTP ${view.httpStatus}` : "No response"}</span>
          {view.code ? ` · ${view.code}` : null}
        </div>
        <div>
          <span>Not a verdict</span>
        </div>
      </div>
      <div className="ins-noanswer-body">
        <h3 id="no-answer-headline" ref={headingRef} tabIndex={-1} className="ins-headline">
          {copy.headline}
        </h3>
        <p>{copy.message}</p>
        {extra ? <p>{extra}</p> : null}
        <p className="ins-noanswer-advice">{copy.advice}</p>
      </div>
    </article>
  );
}
