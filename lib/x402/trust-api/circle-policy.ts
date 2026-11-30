/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */
import { getAddress, isAddress, zeroAddress } from "viem";

export type CircleAllowlistCommand = {
  command: string;
  chain: "ARC";
  policyType: "stablecoin";
  ruleType: "recipient-allowlist";
  targets: `0x${string}`[];
  minCliVersion: "1.4.0";
  requiresHumanOtp: true;
  /** How to run it, and how to change an existing allowlist without losing
   *  the wallet's spending limits. */
  note: string;
  /** What the rule does once applied, and what it is not. Shown beside the
   *  command, in the same words on the site and in the API. */
  warning: string;
};

/**
 * The scope of a recipient allowlist, in the words the site uses too.
 *
 * It is an optional extra control, not a guarantee: Circle documents recipient
 * rules for transfers, and does not say whether they cover x402 signatures or
 * Gateway nanopayments.
 */
export const CIRCLE_ALLOWLIST_SCOPE_WARNING =
  "Once applied, this wallet can send USDC on Arc only to the listed addresses; every other Arc transfer is refused. " +
  "A recipient allowlist coexists with your spending limits. " +
  "Circle's documentation does not say recipient rules cover x402 signatures or Gateway nanopayments, " +
  "so treat this as a limit on direct transfers, not a guarantee of who your x402 client pays.";

/** The read-only command that lists a wallet's current rules. No OTP. */
export const CIRCLE_VIEW_RULES_COMMAND =
  "circle wallet limit --address <YOUR_AGENT_WALLET> --chain ARC --output json";

/**
 * How to run the command, and what to do when an allowlist already exists.
 *
 * Never advise a reset on its own: `circle wallet limit reset` deletes every
 * custom policy for the wallet and chain, spending limits included, and they
 * stay gone until restored by hand. A recipient allowlist is its own rule type,
 * so it does not conflict with a transfer limit and needs no reset to be added.
 */
export const CIRCLE_ALLOWLIST_NOTE = [
  "Optional extra control. Requires Circle CLI 1.4.0+ and an Arc mainnet agent wallet.",
  "Run it yourself in your own interactive terminal: the CLI emails a 6-digit OTP that only the wallet owner enters. Never pass the OTP to an agent.",
  "A recipient allowlist is its own rule type, so it coexists with your spending limits and is added without removing them.",
  `If this wallet already has a recipient allowlist on ARC, the command fails with CONFLICT. To change it, first view your rules with \`${CIRCLE_VIEW_RULES_COMMAND}\` and keep that output:`,
  "a reset removes every custom policy on the wallet and chain, including spending limits and contract allowlists, so after it you must re-add each rule you want to keep, then view the rules again to check them before spending.",
  "Never add --yes to a reset; read its confirmation prompt.",
].join(" ");

export function normalizeAllowlistTargets(addresses: ReadonlyArray<string | null | undefined>): `0x${string}`[] {
  const seen = new Set<string>();
  const targets: `0x${string}`[] = [];
  for (const raw of addresses) {
    if (!raw || !isAddress(raw)) continue;
    const checksummed = getAddress(raw);
    if (checksummed.toLowerCase() === zeroAddress) continue;
    if (seen.has(checksummed)) continue;
    seen.add(checksummed);
    targets.push(checksummed);
  }
  return targets;
}

export function buildCircleRecipientAllowlistCommand(
  addresses: ReadonlyArray<string | null | undefined>,
): CircleAllowlistCommand | null {
  const targets = normalizeAllowlistTargets(addresses);
  if (targets.length === 0) return null;

  const command =
    `circle wallet limit set --address <YOUR_AGENT_WALLET> --chain ARC ` +
    `--policy-type stablecoin --rule-type recipient-allowlist ` +
    `--targets "[${targets.join(",")}]" --output json`;

  return {
    command,
    chain: "ARC",
    policyType: "stablecoin",
    ruleType: "recipient-allowlist",
    targets,
    minCliVersion: "1.4.0",
    requiresHumanOtp: true,
    note: CIRCLE_ALLOWLIST_NOTE,
    warning: CIRCLE_ALLOWLIST_SCOPE_WARNING,
  };
}
