/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { BRAND } from "@/lib/brand";
import { INSTRUMENT_NAV, currentInstrumentHref } from "@/lib/navigation/instrument";
import { BrandMark } from "./brand-mark";

const THEME_STORAGE_KEY = "veyra-instrument-theme";
const THEME_EVENT = "veyra-instrument-theme-change";
type ThemeMode = "light" | "dark";

function readStoredTheme(): ThemeMode | null {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

function getThemeSnapshot(): ThemeMode {
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  const stored = readStoredTheme();
  if (stored) return stored;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getThemeServerSnapshot(): ThemeMode | null {
  return null;
}

function subscribeTheme(onChange: () => void) {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener("change", onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_EVENT, onChange);
  return () => {
    media?.removeEventListener("change", onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_EVENT, onChange);
  };
}

/**
 * The header of the Instrument surface: brand, five links (Nova last), a light/dark
 * switch, and a <details> menu below 760px. The menu is a native disclosure, so it
 * opens and closes without JavaScript; the script only closes it after a navigation
 * or on Escape. Every target is at least 44px tall.
 */
export function InstrumentNav() {
  const pathname = usePathname();
  const current = currentInstrumentHref(pathname);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeServerSnapshot);

  useEffect(() => {
    const stored = readStoredTheme();
    if (stored) {
      document.documentElement.dataset.theme = stored;
    }
  }, []);

  useEffect(() => {
    if (menuRef.current) menuRef.current.open = false;
  }, [pathname]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const menu = menuRef.current;
      if (event.key !== "Escape" || !menu?.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const closeMenu = () => {
    if (menuRef.current) menuRef.current.open = false;
  };

  const toggleTheme = () => {
    const active = theme ?? getThemeSnapshot();
    const next: ThemeMode = active === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures and keep the in-session switch.
    }
    window.dispatchEvent(new Event(THEME_EVENT));
  };

  const nextLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";

  return (
    <header className="ins-header">
      <div className="ins-wrap ins-header-row">
        <Link className="ins-brand" href="/" aria-label={`${BRAND.name} home`}>
          <BrandMark />
          <b>{BRAND.name.toUpperCase()}</b>
          <small>x402 preflight · Arc</small>
        </Link>
        <nav className="ins-links" aria-label="Primary" data-testid="instrument-nav">
          {INSTRUMENT_NAV.map((item) => (
            <Link key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ins-header-actions">
          <button
            type="button"
            className="ins-theme-btn"
            onClick={toggleTheme}
            aria-label={nextLabel}
            aria-pressed={theme === "dark"}
            title={nextLabel}
            data-testid="instrument-theme-toggle"
          >
            {theme === "dark" ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.5" />
                <path
                  d="M8 1.2V3M8 13V14.8M1.2 8H3M13 8H14.8M3.2 3.2L4.5 4.5M11.5 11.5L12.8 12.8M12.8 3.2L11.5 4.5M4.5 11.5L3.2 12.8"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="square"
                />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M12.9 10.2A5.5 5.5 0 0 1 5.8 3.1a5.7 5.7 0 1 0 7.1 7.1Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="miter"
                />
              </svg>
            )}
          </button>
          <Link className="ins-btn ins-btn-ghost ins-header-cta" href="/developers">
            Add to your agent
          </Link>
          <details className="ins-menu" ref={menuRef}>
            <summary aria-label="Menu">Menu</summary>
            <nav className="ins-menu-drop" aria-label="Primary (menu)" data-testid="instrument-menu">
              {INSTRUMENT_NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.href === current ? "page" : undefined}
                  onClick={closeMenu}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
