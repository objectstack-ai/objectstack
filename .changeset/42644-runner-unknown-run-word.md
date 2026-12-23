---
'@objectstack/scenarios': patch
---

fix(scenarios): the `background` command reads a runs list that carries a newer failure or skip word

Clause-②: no
Metadata-protocol: none

`run-scenarios background` parses the target's runs list with the run schema it was released with. A target newer than the runner can record a failure word (`error.reason`) or a skip word (`skipReason`) that schema does not hold, and one such run made the whole list read as off the published schema, so the card was not measured. The runner now drops such a word before the parse: the run keeps its status, its `error.code` and its `error.message`. A failed run still scores 0 and a skipped run is still not measured. Any other member off the schema is still reported.
