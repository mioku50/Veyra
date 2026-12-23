# Veyra Trust MCP server

A remote MCP server. It is free and needs no account and no key.

- URL: `https://agent-commerce-six.vercel.app/api/mcp`
- Transport: Streamable HTTP
- MCP Registry name: `io.github.mioku50/veyra-trust`

## Connect

Claude Code:

```bash
claude mcp add --transport http veyra-trust https://agent-commerce-six.vercel.app/api/mcp
```

Codex:

```bash
codex mcp add veyra-trust --url https://agent-commerce-six.vercel.app/api/mcp
```

Any client that reads a JSON configuration:

```json
{
  "mcpServers": {
    "veyra-trust": {
      "type": "http",
      "url": "https://agent-commerce-six.vercel.app/api/mcp"
    }
  }
}
```

The [plugin](../plugins/veyra-pay-guard) adds this server for you.

## Tools

| Tool | What it does | Input |
| --- | --- | --- |
| `veyra_check_endpoint` | Reads a seller's live Arc offer without paying and answers `pass` or `block` | `resource` (required), `method` (`GET` or `POST`), `budgetUsdc` (up to 5, default 1), `capability` |
| `veyra_endpoint_history` | Shows how recent and how complete Veyra's records of an endpoint are | `resource` (required), `method` (default `POST`) |
| `veyra_list_resources` | Lists Veyra's own free and paid API endpoints | none |

No tool pays, signs or holds funds.

## Read the answer

Act on `preflight.result`:

- `pass`: no concrete reason not to pay was found. Pay only the offer in `preflight.offer`.
- `block`: do not pay. `preflight.blocking` names each condition that failed.

`preflight.checks` lists every condition as `clear`, `tripped` or `not_reported`. `not_reported` means Veyra had nothing to compare with. It does not count as a pass.

Many sellers list another network before Arc. A client that signs the first offer it supports then pays there, not on Arc. Restrict your client to `eip155:5042`, or use the [npm guard](../sdk/x402-guard), which passes on only the checked offer.
