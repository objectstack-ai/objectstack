---
'@objectstack/skills': patch
---

docs(skills): the actions rules teach that a reference param's record ids are read as the caller, and `checkAsCaller: false`

Clause-②: no
Metadata-protocol: none

`objectstack-ui/rules/actions.md` taught an action body to check by hand a record id it takes in its own params. The platform now makes the readability half of that check: every id a reference param carries is read as the caller before the action runs, and one the caller cannot read refuses the whole call with `404 RECORD_NOT_FOUND`. The file now says so:

- **Action body context.** `recordId`, `_selectedIds` and each id a reference param carries are read as the caller, so the body adds only the app's stricter rule (its owner, an active catalogue row). `checkAsCaller: false` on the param exempts it, and the body then owns the check, as it does for an id in any other input (a `text` param, a handler's custom key).
- **The "Add to Campaign" example** keeps its owner-only rule and no longer guards against a campaign the read did not deliver.

The file is the size it was: the new sentences are paid for by cutting two restatements. Nothing an author can write changes.
