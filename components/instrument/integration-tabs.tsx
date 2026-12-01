/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { CodeBlock } from "./code-block";
import { INTEGRATION_SNIPPETS } from "./integration-snippets";

/**
 * MCP | npm guard | REST, as one compact panel beside the check form.
 * WAI-ARIA tabs: arrow keys, Home and End move between tabs; only the active
 * tab is in the tab order.
 */
export function IntegrationTabs({ maxBudget }: { maxBudget: number }) {
  const baseId = useId();
  const [active, setActive] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = INTEGRATION_SNIPPETS.length - 1;
    let next = active;
    if (event.key === "ArrowRight") next = active === last ? 0 : active + 1;
    else if (event.key === "ArrowLeft") next = active === 0 ? last : active - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <section className="ins-panel ins-int" aria-label="Use the check from your agent">
      <div className="ins-pbar">
        <span>Use it from your agent</span>
        <span>same check · three interfaces</span>
      </div>
      <div role="tablist" aria-label="Interface" className="ins-tablist" onKeyDown={onKeyDown}>
        {INTEGRATION_SNIPPETS.map((snippet, index) => (
          <button
            key={snippet.id}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${snippet.id}`}
            aria-selected={index === active}
            aria-controls={`${baseId}-panel-${snippet.id}`}
            tabIndex={index === active ? 0 : -1}
            className="ins-tab"
            onClick={() => setActive(index)}
          >
            {snippet.tab}
          </button>
        ))}
      </div>
      {INTEGRATION_SNIPPETS.map((snippet, index) => (
        <div
          key={snippet.id}
          role="tabpanel"
          id={`${baseId}-panel-${snippet.id}`}
          aria-labelledby={`${baseId}-tab-${snippet.id}`}
          hidden={index !== active}
          className="ins-tabpanel"
        >
          <p className="ins-label">{snippet.eyebrow}</p>
          <h3>{snippet.title}</h3>
          <p>
            {snippet.body}
            {snippet.id === "rest" ? ` The maximum is ${maxBudget} USDC.` : null}
          </p>
          {snippet.note ? <p className="ins-tab-note">{snippet.note}</p> : null}
          <CodeBlock code={snippet.code} language={snippet.language} label={`${snippet.tab} example`} />
        </div>
      ))}
    </section>
  );
}
