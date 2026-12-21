---
'@objectstack/scenarios': patch
---

feat(scenarios): two background cards ship with the library, and `background` ends with a score and cost table

Clause-②: no
Metadata-protocol: none

The open card library now carries two background cards, `ticket_classify` (a `label` grader over `billing`, `technical`, `account`, `feature_request`) and `ticket_summary` (a `summary` grader), over the same six tickets in English and Chinese, so one environment serves both. The published package ships them under `dist/library/docs/qa/scenarios/background/`, and `objectstack-scenarios background` runs them with no `--cards`.

A round of `background` now ends with one table: per card, the agent's model and definition fingerprint, runs ended of those planned, passes, mean score, duration (median and max, from the run rows), web searches, and tokens, which read "not measured" until the run record carries a count.
