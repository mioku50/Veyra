/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { Fragment } from "react";

/** A snake_case code or a dotted JSON key with a line-break opportunity after
 *  each underscore and dot, so a long name wraps at a word joint inside a
 *  narrow cell instead of overflowing it or breaking mid-word. */
export function Breakable({ text }: { text: string }) {
  // Split after each joint by hand: a lookbehind regex does not parse in older Safari.
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "_" || text[index] === ".") {
      parts.push(text.slice(start, index + 1));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  );
}
