/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "30 Nov 2026 16:56 UTC". Always UTC, so a server render and a reader in
 *  another time zone print the same moment. Null for anything unparseable. */
export function formatUtcMinute(value: string | number | Date | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

function parseMoment(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "30 Nov 2026 17:13:30 UTC": readouts are valid for minutes, so they print seconds. */
export function formatUtcSecond(value: string | number | Date | null | undefined): string | null {
  const date = parseMoment(value);
  if (!date) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} `
    + `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())} UTC`;
}

/** "17:18:30 UTC": the clock time alone, for an expiry printed next to its issue date. */
export function formatUtcClock(value: string | number | Date | null | undefined): string | null {
  const date = parseMoment(value);
  if (!date) return null;
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())} UTC`;
}

/** "0.100000": USDC is printed with its six decimals, so a budget and a price line up. */
export function formatUsdc6(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(6) : null;
}

/** "0xa0588bab…c7f4c6": a long hash with its head and tail, for a line of prose. */
export function shortHex(value: string, head = 10, tail = 6): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}
