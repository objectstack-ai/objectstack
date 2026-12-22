---
'@object-ui/core': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/react': patch
---

Clause-②: no
Metadata-protocol: none

`DATEFORMAT` names a moment by the same clock as the `datetime` column, and a job's next runs are the times it really runs at (objectstack#42609).

- `DATEFORMAT` prints a value with a time in the display zone: the workspace's time zone, else the deployment's default, else UTC. It used the browser's zone, so a page could show `05:04` in a sentence and `1:04 pm` in a table for one moment. On a host that shows each viewer their own zone, it still prints the viewer's. A date-only value prints as before, and so does everything `DATEADD` and `DATEDIFF` answer.
- Studio reads a job's cron expression in the job's own `timezone`, or `UTC` when it declares none, as the scheduler does. It was read in the browser's zone, so the listed next runs were not when the job runs.
- Studio reads the served time zone, locale and currency, as every app page does. It never asked for them, so its times followed the browser's clock. Dates, times, numbers and amounts in Studio's previews and record lists now follow the workspace's settings. A flow's run history, an agent's runs and background status, the time a spent AI allowance frees up on an agent's Test run tab, and a job's next runs show the workspace's zone on the 12-hour clock the `datetime` column draws. An agent's run now shows its year and seconds too.
- An expression already on the page that names `DATEFORMAT` is evaluated again when the zone arrives, so a slow answer leaves no text on the browser's clock. Every other node is left alone.
