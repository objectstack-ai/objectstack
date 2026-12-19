---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

`skill-evals` takes `--arms with-skill`, which runs behaviour cases on the with-skill arm alone and asks no no-skill turn, so a routine round no longer pays for the baseline. `--arms both` stays the default, and trigger cases run on the with-skill arm under either. Every new `round.json` records the set as `scope.armSet`; a `with-skill` round's summary says no no-skill turn ran and leaves out the columns that compare the arms, so it never reads as a lift measured against a two-arm baseline, and `--regrade` keeps the set. The runner is checkout-only; the published package's README documents the flag.
