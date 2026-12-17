---
'@object-ui/app-shell': patch
---

chore(console): the AI usage indicator no longer carries the retired 5-hour window

Clause-②: no
Metadata-protocol: none

The control plane retired the rolling 5-hour AI usage window: the usage answer's `resetKind` is now always `weekly`, and no 5-hour refusal is sent. The console's AI usage indicator drops the branch that drew a reset line for that window, and `AiUsageResetKind` no longer lists `fiveHour`. A control plane that still answered `fiveHour` would now get no reset line, the same as any other window this build does not know; the ring and the used figure still render. Weekly, daily and monthly reset lines are unchanged. Nothing to migrate.
