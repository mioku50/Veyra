"use client";

/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { NOVA_STORAGE_KEYS } from "@/lib/nova/storage";

function subscribeToStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function readHasSavedAgent(): boolean {
  try {
    const id = window.localStorage.getItem(NOVA_STORAGE_KEYS.id);
    const key = window.localStorage.getItem(NOVA_STORAGE_KEYS.key);
    return Boolean(id?.trim() && key?.trim());
  } catch {
    return false;
  }
}

function getServerSnapshot(): boolean {
  return false;
}

export function NovaReturnBanner() {
  const hasAgent = useSyncExternalStore(
    subscribeToStorage,
    readHasSavedAgent,
    getServerSnapshot,
  );

  if (!hasAgent) return null;

  return (
    <div role="region" aria-label="Personal agent" className="ins-nova-return">
      <p>Your personal agent (Nova) is saved in this browser.</p>
      <Link href="/nova" className="ins-link ins-tap">
        Continue to your agent →
      </Link>
    </div>
  );
}
