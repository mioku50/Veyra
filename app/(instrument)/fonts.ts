/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

/* IBM Plex for the Instrument surface. Sans for headings and prose; Mono for
   every measured value, label, code, timestamp and number. Both expose a CSS
   variable that styles/instrument.css points --font-sans and --font-mono at,
   inside [data-surface="instrument"] only, so the rest of the product keeps
   DM Sans and JetBrains Mono. */

// IBM Plex Sans is a variable font on Google Fonts (wght 100-700), so one file
// covers the 400-700 range the surface uses.
export const plexSans = IBM_Plex_Sans({
  variable: "--font-plex-sans",
  subsets: ["latin"],
  display: "swap",
});

// IBM Plex Mono is not variable: the four weights are listed.
export const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
});

export const instrumentFontVariables = `${plexSans.variable} ${plexMono.variable}`;
