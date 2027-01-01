---
'@objectstack/objectql': patch
'@objectstack/plugin-sharing': patch
---

A save of a line on a remote database waits for fewer requests.

Clause-②: yes (widening)
Metadata-protocol: none

A save of a line also stores the totals above it, and each of those writes asked the database again whether its object has a sharing rule, and for the organization's home currency. Now all the totals one save moves are asked about together, once, after the last of them is stored, and the home currency is read once for the whole save. A home currency that is recorded costs no request at all.

With 32 ms per request, one new line under an order and a project took 30 requests and now takes 25, and an import of 200 lines into 20 orders took 313 and now takes 230.

Nothing is remembered from one save to the next: a sharing rule stored on another server is seen by the next write, as before.

New for code that builds on the engine: `openRollUps` and its type `OpenRollUps` are exported, `HomeAmountServing` has an optional `currencyToRound`, and the resolver that `setHomeLocalizationResolver` takes can carry an optional `currencyAlone`, which answers the currency without the time zone. Code that gives neither works as before.
