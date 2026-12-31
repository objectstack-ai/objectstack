---
'@objectstack/service-job': patch
'@objectstack/trigger-schedule': patch
---

fix(service-job): an interval flow or job runs on a server that restarts more often than the interval

Clause-②: no
Metadata-protocol: none

- A flow or job that runs every fixed interval counted from the start of the server. On a server restarted more often than the interval it never ran, and nothing showed it. It now counts from the moment the job was first registered, so a restart, a run started by hand or a second server moves none of its times.
- A run that came due while no server was running is not made up for at the start. For a flow it stands in the run history as `missed`; the next one runs when it is due.
- After this update an existing interval job runs at times counted from its first registration, so its first run can come sooner than one interval after the start. A flow can show one `missed` run for the restart that brings the update.
- The in-memory job adapters keep nothing across a restart and count from each start, as before.
