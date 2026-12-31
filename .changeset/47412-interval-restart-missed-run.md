---
'@objectstack/trigger-schedule': patch
---

fix(trigger-schedule): a restart no longer records a missed interval run when none was due

Clause-②: no
Metadata-protocol: none

- A flow that runs every fixed interval could show a `missed` run in its history after a restart, although the restart fell between two runs. The check counted due times from round clock marks, and the timer counts from the server's start and from each run. Both now count from the same point.
- A run that was owed while no server was running is still recorded, now with the time it was due by that timer.
- Flows on a cron expression or a single date are unchanged.
