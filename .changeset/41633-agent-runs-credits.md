---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(studio): the agent Runs list shows what each run cost in AI credits (objectstack#41633)

The Runs tab gains a Credits column (after Web searches) reading the run
record's `creditsUsed` (cloud#6012), and the phone rows add "N credits" to
their detail line. A run with no recorded cost (recorded before the cost, a
skipped run, a producer that stamps none) reads "—" with "Not measured", never
0. The run's token counts are not shown. A run that failed on `credit_exhausted` now says the AI credits ran out.

Clause-②: no
Metadata-protocol: none
