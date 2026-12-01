/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import { useEffect, useRef, useState } from "react";

/** A code sample that scrolls sideways instead of wrapping mid-token, with a
 *  44px Copy button whose label turns to "Copied". */
export function CodeBlock({ code, language, label }: { code: string; language: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <div className="ins-code">
      <div className="ins-code-bar">
        <span className="ins-label">
          {language} <span className="ins-code-hint">· scrolls →</span>
        </span>
        <button type="button" className="ins-copy" onClick={() => void copy()} aria-label={`Copy ${label}`}>
          <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select" : "Copy"}</span>
        </button>
      </div>
      {/* Focusable so it can scroll by keyboard, and a region so its name is valid. */}
      <pre tabIndex={0} role="region" aria-label={label}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
