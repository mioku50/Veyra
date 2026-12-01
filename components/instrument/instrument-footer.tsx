/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { VEYRA_IDENTITY, shortHash } from "./identity";
import { GUARD_MIN_VERSION, GUARD_PUBLISHED } from "./integration-snippets";

const PRODUCT_LINKS = [
  { href: "/#check", label: "Free check" },
  { href: "/check", label: "Arc index" },
  { href: "/state", label: "State of Arc x402" },
  { href: "/nova", label: "Nova" },
] as const;

const DEVELOPER_LINKS = [
  { href: "/developers", label: "API & MCP" },
  { href: "/openapi/veyra-arc-trust-api.json", label: "OpenAPI" },
  { href: "/llms.txt", label: "llms.txt" },
  { href: "/state.json", label: "State of Arc x402 as JSON" },
  // npm serves 0.1.0 as latest until the owner publishes the fixed release, and the link says so.
  {
    href: "https://www.npmjs.com/package/veyra-trust-guard",
    label: GUARD_PUBLISHED
      ? `veyra-trust-guard ${GUARD_MIN_VERSION} or later on npm`
      : `veyra-trust-guard on npm (${GUARD_MIN_VERSION} not published yet; do not install 0.1.0)`,
  },
  { href: "https://github.com/mioku50/Veyra", label: "Source on GitHub · Apache-2.0" },
] as const;

function FooterLink({ href, label }: { href: string; label: string }) {
  const external = href.startsWith("http");
  if (external) {
    return (
      <a className="ins-link" href={href} rel="noopener noreferrer" target="_blank">
        {label}
      </a>
    );
  }
  // Machine-readable files are plain anchors: there is no page to prefetch.
  if (/\.(json|txt)$/.test(href)) {
    return (
      <a className="ins-link" href={href}>
        {label}
      </a>
    );
  }
  return (
    <Link className="ins-link" href={href}>
      {label}
    </Link>
  );
}

/**
 * The footer faceplate: Veyra's own on-chain identity, stated as facts with
 * their sources (registry, mint transaction, registration file), and the one
 * sentence that bounds what Veyra does with money.
 */
export function InstrumentFooter() {
  const { agentId } = VEYRA_IDENTITY;
  return (
    <footer className="ins-footer" data-testid="instrument-footer">
      <div className="ins-wrap ins-footer-grid">
        <div>
          <span className="ins-label">On-chain identity</span>
          <div className="ins-footer-id">
            {agentId !== null ? `ERC-8004 · Agent #${agentId}` : "ERC-8004 · not registered"}
          </div>
          <p className="ins-mono ins-anywhere">
            {VEYRA_IDENTITY.networkName} · IdentityRegistry {VEYRA_IDENTITY.registry}
            {agentId !== null ? ` · minted ${VEYRA_IDENTITY.mintedOn}` : null}
          </p>
          <ul>
            <li>
              <a className="ins-link" href={VEYRA_IDENTITY.registrationPath}>
                Registration file →
              </a>
            </li>
            {agentId !== null ? (
              <li>
                <a
                  className="ins-link"
                  href={`${VEYRA_IDENTITY.explorer}/tx/${VEYRA_IDENTITY.mintTx}`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {/* One flex item, so the spaces inside the label survive. */}
                  <span>
                    Mint transaction <span className="ins-mono">{shortHash(VEYRA_IDENTITY.mintTx)}</span> →
                  </span>
                </a>
              </li>
            ) : null}
          </ul>
          <p>
            {BRAND.name} observes and reports. It never pays and never holds funds: every payment happens in the
            buyer&apos;s own x402 client, under the buyer&apos;s own rules.
          </p>
        </div>
        <div>
          <span className="ins-label">Product</span>
          <ul>
            {PRODUCT_LINKS.map((link) => (
              <li key={link.href}>
                <FooterLink {...link} />
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span className="ins-label">Developers</span>
          <ul>
            {DEVELOPER_LINKS.map((link) => (
              <li key={link.href}>
                <FooterLink {...link} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
