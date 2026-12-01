/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from "react";
import { InstrumentFooter } from "@/components/instrument/instrument-footer";
import { InstrumentNav } from "@/components/instrument/instrument-nav";
import { StatusStrip } from "@/components/instrument/status-strip";
import { instrumentFontVariables } from "./fonts";

/**
 * The Instrument surface: the public check, index, State of Arc x402 and
 * developer pages. A route group, so every URL is unchanged, and a nested
 * layout rather than a second root layout, so moving to /nova or /console and
 * back is a client navigation, not a full reload.
 *
 * The wrapper carries the scoped tokens (styles/instrument.css) and the IBM
 * Plex variables. CommandCenterLayout sees the same paths through
 * isInstrumentPath and leaves out the Topbar, sidebars and bottom bar, so this
 * header is the only navigation on these pages. Each page renders its own
 * main landmark.
 */
export default function InstrumentLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-surface="instrument" className={instrumentFontVariables}>
      {/* The first Tab stop: past the strip and the header to the page itself. */}
      <a className="ins-skip" href="#content">
        Skip to content
      </a>
      <StatusStrip />
      <InstrumentNav />
      <div className="ins-main" id="content">
        {children}
      </div>
      <InstrumentFooter />
    </div>
  );
}
