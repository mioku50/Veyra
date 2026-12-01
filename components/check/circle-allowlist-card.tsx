"use client";

/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { CodeBlock } from "@/components/instrument/code-block";
import { buildCircleRecipientAllowlistCommand } from "@/lib/x402/trust-api/circle-policy";

type Props = {
  payToAddresses: ReadonlyArray<string>;
};

/**
 * An optional Circle CLI recipient allowlist for the payee a check saw. The
 * scope warning and the how-to note come from the same builder the API uses,
 * so the site and arc/select say the same thing. The command scrolls sideways
 * instead of breaking an address in half.
 */
export function CircleAllowlistCard({ payToAddresses }: Props) {
  const policy = buildCircleRecipientAllowlistCommand(payToAddresses);
  if (!policy) return null;

  return (
    <section className="ins-panel ins-allowlist" aria-labelledby="circle-allowlist-heading">
      <div className="ins-pbar">
        <h3 id="circle-allowlist-heading" className="ins-pbar-title">
          Circle CLI recipient allowlist
        </h3>
        <span>Arc Mainnet · CLI {policy.minCliVersion}+</span>
      </div>
      <div className="ins-allowlist-body">
        <p>
          Optional. Replace <code>&lt;YOUR_AGENT_WALLET&gt;</code> with your Arc Mainnet agent wallet address and run the command in
          your own terminal.
        </p>
        <CodeBlock code={policy.command} language="shell" label="Circle CLI recipient allowlist command" />
        <p className="ins-allowlist-warning">
          <span className="ins-label">Scope</span>
          {policy.warning}
        </p>
        <p className="ins-fine">{policy.note}</p>
      </div>
    </section>
  );
}
