/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

/** "see notes": opens the Notes fold before the page moves to it. Below 760px
 *  the folds start closed, so following the link alone would land on a
 *  closed fold. Focus moves to the fold's summary. */
export function NotesLink({ notesId }: { notesId: string }) {
  return (
    <a
      className="ins-link"
      href={`#${notesId}`}
      onClick={() => {
        const fold = document.getElementById(notesId);
        if (!(fold instanceof HTMLDetailsElement)) return;
        fold.open = true;
        window.requestAnimationFrame(() => fold.querySelector("summary")?.focus());
      }}
    >
      see notes
    </a>
  );
}
