# Veyra

**Check an x402 seller before your AI agent pays it.** Free, no account, no key.

[![Tests](https://github.com/mioku50/Veyra/actions/workflows/test.yml/badge.svg)](https://github.com/mioku50/Veyra/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/veyra-trust-guard?label=veyra-trust-guard)](https://www.npmjs.com/package/veyra-trust-guard)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Veyra Trust MCP server](https://mcprush.com/badge/veyra-trust-mcp/card.svg)](https://mcprush.com/to/veyra-trust-mcp?ref=badge)

An x402 seller names its price, network and wallet at the moment your agent asks. Veyra reads that offer first, without paying. It compares the price with your budget and the wallet with the seller's public listing, and answers `pass` or `block` with the reasons. It checks USDC offers on Arc mainnet.

Try it in the browser: **[agent-commerce-six.vercel.app](https://agent-commerce-six.vercel.app)**

## Three ways to use it

### 1. Plugin for Claude Code and Codex

Checks every payment your agent makes with the Circle CLI or an x402 MCP tool. The agent does not have to remember to ask.

Claude Code:

```text
/plugin marketplace add mioku50/Veyra
/plugin install veyra-pay-guard@veyra
```

Codex:

```bash
codex plugin marketplace add mioku50/Veyra
codex plugin add veyra-pay-guard@veyra
```

Then trust the hooks when Codex asks. Until you do, Codex skips them and payments run unchecked.

[What the plugin covers, and what it does not](plugins/veyra-pay-guard)

### 2. MCP server

For any agent that speaks MCP:

```bash
claude mcp add --transport http veyra-trust https://agent-commerce-six.vercel.app/api/mcp
```

[Tools, inputs and other clients](docs/mcp.md)

### 3. npm guard for your own code

Wraps `fetch`. After a pass, your x402 client sees only the offer Veyra checked, so it cannot sign another one.

```bash
npm install veyra-trust-guard@^0.2.0
```

[How the guard decides](sdk/x402-guard)

## What an answer means

- **`pass`**: Veyra found no concrete reason not to pay. It does not vouch for the seller, and it does not test what arrives after payment.
- **`block`**: at least one condition failed. `preflight.blocking` names each one.

Veyra never pays and never holds your funds. You pay with your own wallet, under your own rules.

## What sellers send back

In December 2026 we tried to buy one answer from each of 35 Arc sellers. 25 answered, 10 did not take the payment, and none took the money without answering. [Results](https://agent-commerce-six.vercel.app/state#paid) · [Method and limits](docs/paid-calls.md)

## What is in this repository

| Path | What it is |
| --- | --- |
| [`plugins/veyra-pay-guard`](plugins/veyra-pay-guard) | The plugin for Claude Code and Codex |
| [`sdk/x402-guard`](sdk/x402-guard) | Source of the `veyra-trust-guard` npm package |
| [`server.json`](server.json), [`docs/mcp.md`](docs/mcp.md) | The MCP server's registry entry and its documentation |
| [`docs`](docs) | How the paid calls were made, and the SQL behind the [market page](https://agent-commerce-six.vercel.app/state) |

The code of the hosted service that answers the checks is not in this repository.

## Contribute

You can add a payment tool the plugin does not know yet, report a wrong answer, or ask us to check your own endpoint. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

Apache-2.0. Veyra is independent and is not affiliated with Circle or Arc.
