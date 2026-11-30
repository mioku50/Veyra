/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { BRAND } from "@/lib/brand";
import { INSTRUMENT_NAV, currentInstrumentHref } from "@/lib/navigation/instrument";
import { BrandMark } from "./brand-mark";

/**
 * The header of the Instrument surface: brand, five links (Nova last), and a
 * <details> menu below 760px. The menu is a native disclosure, so it opens and
 * closes without JavaScript; the script only closes it after a navigation or
 * on Escape. Every target is at least 44px tall.
 */
export function InstrumentNav() {
  const pathname = usePathname();
  const current = currentInstrumentHref(pathname);
  const menuRef = useRef<HTMLDetailsElement>(null);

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
    </header>
  );
}
