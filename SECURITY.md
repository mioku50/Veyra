# Security

## Report a problem

Please do not open a public issue. Use [private vulnerability reporting](https://github.com/mioku50/Veyra/security/advisories/new) and include:

- what an attacker can do;
- the shortest steps that show it;
- the version of the plugin or npm package.

We aim to answer within 48 hours.

Most useful to us:

- a payment command that the plugin should see and does not;
- a way to make the plugin or the npm guard let a blocked payment through;
- anything that sends more from your machine than the URL, the method and the budget.

## Supported versions

The latest release of the plugin and `veyra-trust-guard` 0.2.0 or later. Do not use `veyra-trust-guard` 0.1.0: it does not filter the seller's offers.

## Known limits

The plugin is a seat belt for an honest agent, not a sandbox. An agent can pay in a way the plugin does not see. To enforce a limit, set a spending policy on the wallet itself.
