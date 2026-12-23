# Contributing

Thank you for helping. This repository holds the plugin, the npm guard and the MCP documentation. The hosted service behind them is developed elsewhere, so a wrong answer from a check is best reported as an issue.

## Good places to start

- **Teach the plugin a payment tool.** It knows the Circle CLI and x402 MCP tools. Another wallet CLI needs a reader in `plugins/veyra-pay-guard/scripts/pay-guard.mjs` and tests.
- **Bring the plugin to another agent**, if that agent has hooks that run before a command.
- **Report a wrong answer.** Open an issue with the endpoint URL and what you expected.
- **Sell on Arc?** Open a "Check my endpoint" issue and we will tell you what buyers' agents see.

For a larger change, open an issue first, so that nobody does the work twice.

## Set up

You need Node 22 or later.

```bash
git clone https://github.com/mioku50/Veyra.git
cd Veyra
npm install
npm test
```

The tests are offline. They run the plugin against a local fake server and pay nothing.

Try your copy of the plugin in Claude Code:

```bash
claude --plugin-dir ./plugins/veyra-pay-guard
```

## Rules the plugin must keep

A change that breaks one of these will not be merged:

1. It never approves a payment. It denies, asks, or stays silent and leaves the decision to the user's own permission rules.
2. When a check could not be done, it asks or denies. It never lets the payment through in silence.
3. It sends Veyra the URL, the HTTP method and the budget, and nothing else from the command.
4. A command that is not a payment passes without output and without a network request.

## Pull requests

- Keep one change per pull request, and add a test that fails without it.
- Say what you ran and what you could not test.
- Never commit keys, tokens, wallet secrets or `.env` files.
- We copy merged changes into the main code base and keep your name on them.

By contributing you agree that your work is licensed under Apache-2.0.
