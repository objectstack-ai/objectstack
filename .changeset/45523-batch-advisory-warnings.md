---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@object-ui/data-objectstack': patch
---

Clause-②: yes (widening)
Metadata-protocol: added

fix(rest,ui): a warning of a validation rule is shown when a form saves a record together with its lines (#45523).

- **`POST /api/v1/batch` answers the advisory rule hits of its writes.** A rule with `severity: 'warning'` or `'info'` lets a save through and says something about it. The answer now carries those as `warnings`, beside `results`: the entries `PATCH /api/v1/data/:object/:id` answers, each with the `index` of its operation, a parent's and a line's alike. The key is left out when no rule hit, and a refused batch answers none. An answer replayed for an `Idempotency-Key` carries none. The per-object bulk routes still answer none.
- **The console shows the parent's warning on the save toast,** as it does for a record saved alone. The warnings of the lines come up together on one toast, each sentence once, however many lines a rule hit.

New exports: `CrossObjectBatchWarningSchema` and the type `CrossObjectBatchWarning` on `@objectstack/spec/api`.
