---
'@objectstack/rest': patch
---

Clause-②: yes
Metadata-protocol: none

`@objectstack/rest` exports `forwardCredentialInFlight(presented, method, url): boolean`, a non-spending check that a request is the agent `api` forward in flight. It applies exactly `redeemForwardCredential`'s conditions (the forward's own handle in this async chain, not spent, not expired, same method, same route) through the same predicates, and changes nothing, so host middleware that runs ahead of a forward's target can ask without leaving the target nothing to redeem. A request arriving over the network always answers `false`.
