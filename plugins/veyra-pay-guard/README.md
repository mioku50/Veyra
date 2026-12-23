# Veyra Pay Guard

A plugin for Claude Code and Codex. When the agent is about to pay an x402 endpoint, a hook asks [Veyra](https://github.com/mioku50/Veyra)'s free verdict about that endpoint before the command runs. The agent does not have to remember to ask.

Veyra never pays and never holds funds. The guard needs no account and no key.

## Install

It needs Node 20 or later on `PATH`.

**Claude Code**

```text
/plugin marketplace add mioku50/Veyra
/plugin install veyra-pay-guard@veyra
/reload-plugins
```

**Codex**

```bash
codex plugin marketplace add mioku50/Veyra
codex plugin add veyra-pay-guard@veyra
```

Then start `codex` once. It says that hooks need review: choose **Review hooks** and trust both, or open `/hooks` later. **Until you trust them, Codex skips the hooks and payments run unchecked**, and `codex exec` does not warn about it. Codex asks again after an update that changes the script.

The plugin also adds the `veyra-trust` MCP server (free endpoint checks) and a short skill on paying a checked offer on Arc.

## What it covers

- The Circle CLI: `circle services pay ...`, also through `npx`, with variables in front, in a pipe or a list, in `$(...)`, and inside `bash -c "..."`.
- MCP tools with `x402` in their name and a URL in their input, such as `initiate_x402_request`.

Every other tool call passes without output and without a network request. `--estimate`, `--help` and `circle services inspect` are not payments.

## What it does

| Payment | Answer |
| --- | --- |
| On Arc, Veyra finds a reason not to pay | **Denied**, with the reasons in plain words. |
| On Arc, no reason found, and the command has a price cap | **No decision.** Your normal permission rules apply. The agent gets the checked payee, price and network as context. |
| On Arc, no reason found, but no price cap | **Stopped once.** The agent gets the same command back with `--max-amount` written in, and running that is all it takes. Without a cap the Circle CLI pays whatever the seller asks at that moment. |
| On another chain, or the tool names none | **You are asked.** Veyra checks only the Arc mainnet USDC offer. The question names that offer, if there is one, and gives the same command for Arc. |
| The check could not be done: Veyra is unreachable or slow, the URL comes from a shell variable, several payments in one command, a loop | **You are asked.** Never allowed in silence. |

A pass means no concrete reason not to pay was found. It is not an endorsement of the seller and does not test delivery after payment.

**In Codex, "you are asked" becomes "stopped".** Codex hooks can deny a command, but Codex does not support asking from this hook: it reports the hook as failed and runs the command. So the guard denies there and says why. If you want such a payment anyway, run it in your own terminal. The same happens in Claude Code when nobody can answer, as with `claude -p`.

## Settings

Environment variables, read when the hook runs:

| Variable | Effect |
| --- | --- |
| `VEYRA_GUARD_ON_ERROR=deny` | Deny instead of asking when the check could not be done. There is no setting that allows. |
| `VEYRA_GUARD_URL` | Another verdict URL. It must be `https`, except on `localhost`. |
| `VEYRA_GUARD_TIMEOUT_MS` | Wait less than the default 20 seconds. Veyra gives a slow seller 10 seconds, so a value below that turns slow sellers into questions. |
| `VEYRA_GUARD_NO_STATS=1` | Send `Sec-GPC: 1`, which keeps the check out of Veyra's weekly usage count. |

## What leaves your machine

For a payment, one request to Veyra with the endpoint URL, the HTTP method and the budget (`--max-amount`, at most 5 USDC). Nothing else from the command is sent: no body, headers, wallet address, session id or other text.

- The URL is sent whole, with its query string but without a `#fragment`. Do not put secrets in it. A URL with `user:password@` is not sent; you are asked instead.
- Veyra then requests that URL from the seller, without paying.
- Veyra counts how many network addresses use it each week, with a keyed hash of the address. It stores no address and no request content for that.

## Limits

This is a seat belt for an honest agent, not a sandbox.

- **An agent can get around it** by paying some other way: a script file, another wallet tool, its own x402 client, a renamed binary. To enforce a limit, set a spending policy on the wallet itself.
- **The check comes before the payment, not with it.** The seller answers the Circle CLI separately and can name another price or payee then. `--max-amount` holds the price. Nothing here holds the payee; for code you write yourself, the [`veyra-trust-guard`](https://github.com/mioku50/Veyra/tree/main/sdk/x402-guard) npm package does, by releasing only the checked offer to your client.
- **On a pass, the context reaches the agent with the command's result**, not before it. A cap above the checked price is your choice, so it is remarked on and not held.
- **The Circle CLI (1.1.4) ignores `--flag=value`.** `--max-amount=0.10` sets no cap at all. The guard stops such a payment; write `--max-amount 0.10`.
- For MCP tools the guard does not read the tool's own price limit, because its unit differs between tools. A tool call without a URL, such as `complete_x402_request`, is not checked.
- If Node is missing the hook cannot start. Claude Code then shows `hook failed` and runs shell commands anyway, and blocks x402 MCP tools.
- PowerShell commands are read by the same shell reader. What it cannot read becomes a question.

## Tests

The repository's tests run the hook script against a local fake verdict server. They pay nothing.

Apache-2.0.
