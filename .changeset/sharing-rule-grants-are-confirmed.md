---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the grants of a sharing rule are the ones the rule gives

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) nothing a deployment stores or writes changes shape; the recomputes that already run bring the grants in line, so there is nothing for an upgrader to migrate -->

- **The grants of a sharing rule follow the rule, its people and its records as they are committed.** It holds for every recompute: a whole rule, one record, one person, and a declared rule across organizations.
- **A recompute that cannot confirm its grants says so.** `evaluateRule` and `POST /api/v1/sharing/rules/:idOrName/evaluate` answer an error (`RulePassUnconfirmedError`), and a recompute that follows a commit logs one. Both name the rule and the remedy: evaluate the rule again once the database answers, save it, or restart the server. Switching a declared sharing rule fails when the activation ledger cannot be read.
- The counts `evaluateRule` answers describe the grants that stand when it answers.
- A recompute that writes grants reads about twice as much; one that writes none reads as before. An update of a shared record inside a transaction costs one more read.
