---
name: pay-on-arc
description: How to pay an x402 endpoint on Arc mainnet with the offer Veyra checked. Use before running `circle services pay`, before calling an x402 payment tool, or after the Veyra pay guard stopped or questioned a payment.
---

# Pay an x402 endpoint on Arc

A hook in this plugin checks a payment with Veyra when the payment command is about to run. These steps get a payment through it on the first try.

1. **Check first. It is free and needs no key.** Call the MCP tool `veyra_check_endpoint` with `resource` (the full URL), `method` (the one you will use) and `budgetUsdc` (the most this call may cost, up to 5).
2. **Read `preflight.result`.** On `block`, do not pay: tell the user which codes in `preflight.blocking` tripped. On `pass`, take the price from `preflight.offer.amountAtomic` (6 decimals: `10000` is 0.01 USDC) and the payee from `preflight.offer.payTo`.
3. **Pay that offer on Arc, with a price cap:**

   ```bash
   circle services pay "https://seller.example/v1/search" --address 0xYourWallet --chain ARC --max-amount 0.01
   ```

   For a POST, add `-X POST -d '{"query":"..."}'`.

Write the command so that it can be checked:

- One payment per command, outside loops and functions, with the full URL written out and quoted. A URL built from a variable cannot be checked.
- Put a space between a flag and its value. The Circle CLI ignores `--max-amount=0.01`, so the guard stops that payment.

When the guard answers:

- **Stopped for a missing price cap**: the check passed. Run the command the guard gives back.
- **Denied for any other reason**: the endpoint's Arc offer has a concrete problem, or it costs more than the cap. Tell the user what was found. Do not try the same payment through another tool, another chain or a script.
- **The user is asked**: Veyra could not check the payment, or it is on another chain. If the reason gives an Arc command and the wallet holds USDC on Arc, suggest that command.
- **Allowed**: the checked payee and price arrive as context next to the command's result. If the receipt names another payee or a higher price, tell the user.

A pass means no concrete reason not to pay was found. It does not endorse the seller and does not test delivery.
