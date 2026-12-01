/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { blockCodeCaption } from "./plain-language";
import { Stamp } from "./stamp";
import type { ReadoutView } from "./verdict-view";

/** The compact BLOCK: one strip with the stamp, the tripped codes and the
 *  API's own detail for the first of them. */
export function BlockStrip({ view }: { view: ReadoutView }) {
  const tripped = view.checks.filter((check) => check.status === "tripped");
  const detail = tripped[0]?.detail ?? view.blocking[0]?.detail ?? null;
  return (
    <div className="ins-blk">
      <Stamp result="block" compact />
      <div>
        <code className="ins-tone-tripped">block: {tripped.map((check) => check.code).join(", ") || "reported"}</code>
        {detail ? <p>{detail}</p> : null}
      </div>
      <div className="ins-label ins-blk-meta">
        {view.summary.tripped} of {view.summary.total} tripped
        <br />
        agent stops before signing
      </div>
    </div>
  );
}

/** Every block condition on the check, with the tripped ones solid. */
export function BlockCodeList({ view }: { view: ReadoutView }) {
  return (
    <>
      <p className="ins-codes-cap">{blockCodeCaption(view)}</p>
      <ul className="ins-codes" aria-label="Block conditions on this check">
        {view.checks.map((check) => (
          <li key={check.code} className={`ins-codes-${check.status}`}>
            {check.code}
            {check.status === "tripped" ? " · tripped" : check.status === "not_reported" ? " · not reported" : ""}
          </li>
        ))}
      </ul>
    </>
  );
}
