# How we made the paid calls

On 23 December 2026 Veyra tried to buy one answer from each of 35 x402 sellers on Arc. This page says how. The results are on the [market page](https://agent-commerce-six.vercel.app/state#paid) and in [a JSON file](https://agent-commerce-six.vercel.app/data/delivery-probe-2026-12.json).

## Which sellers

- One endpoint per host, taken from public x402 catalogues.
- 0.10 USDC or less per call.
- Read-only by its path and description: prices, rates, news, statistics. Nothing that sends, buys, books or looks up a person.
- No more than three hosts of one operator. Hosts under one domain, or paid to one wallet, count as one operator.
- If an endpoint needed input, we used the example from its own offer. If it gave no example, we left it out.

## How each call was made

1. We read the seller's offer again just before paying. It had to pass Veyra's check, with the same wallet and no higher price than planned.
2. We sent one payment, with the Circle CLI, from a Circle agent wallet on Arc, with a price cap.
3. We compared our balance with the sum of the calls. They matched to the last digit.

No host was paid twice.

## What the results say

- **Answered**: the answer had the declared type and fields. If the seller declared nothing, any answer that was not an error counted.
- **Answered, unlike declared**: an answer came, but without the fields the seller had declared.
- **Payment not taken**: the seller did not accept the payment, and no money left the wallet.

## What they do not say

- It was one call on one day. It does not show how a seller usually behaves.
- We did not check whether the values in the answers are right.
- The buyer was a smart contract wallet. Some payment services may not accept its signature, so a seller that did not take this payment may still serve other buyers.
