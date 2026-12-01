/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import { VEYRA_AGENT_REGISTRY, VEYRA_ARC_AGENT_ID } from "@/lib/erc8004/veyra-registration";

/** Veyra's own ERC-8004 identity on Arc mainnet, as the footer and the status
 *  strip show it. lib/erc8004/veyra-registration pulls in viem, so import this
 *  from server components only. The mint transaction is the one README.md links to; the
 *  registration file is served by app/.well-known/agent-registration.json. */
export const VEYRA_IDENTITY = {
  agentId: VEYRA_ARC_AGENT_ID,
  network: "eip155:5042",
  networkName: "Arc Mainnet",
  /** CAIP-10 style "eip155:5042:0x8004…" reference of the IdentityRegistry. */
  registry: VEYRA_AGENT_REGISTRY,
  registrationPath: "/.well-known/agent-registration.json",
  mintedOn: "27 Sep 2026",
  mintTx: "0xd770ed6af88eb3adc8756365b2e9a6a50377e13bdd3ee408f45b7102770b05b4",
  explorer: "https://explorer.arc.io",
} as const;

export function shortHash(value: string, head = 10, tail = 4): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}
