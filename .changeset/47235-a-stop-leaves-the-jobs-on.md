---
'@objectstack/service-job': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-mailbox': patch
---

fix(service-job): a server that stops leaves the platform's jobs active for the other servers

Clause-②: yes (widening)
Metadata-protocol: none

Several servers on one database share the list of background jobs (`sys_job`). When one of them stopped in the ordinary way, five jobs that the others still ran were shown as switched off: the approval deadline check, the two checks of sharing rules, the knowledge reconcile and the mailbox sync. *Run Again* was refused for them until a server started.

A server that stops now takes these jobs off itself and leaves their rows as they are.

- The rows also stay active after the last server has stopped.
- If you then take a feature out of the deployment, the row of its job stays active although no server runs it, as it did after a crash. *Run Again* answers there that the server has not loaded the job.
- New: `DbJobAdapter.disarmHere(name)` takes a job off this server only and writes nothing to its row. A plugin of your own that calls `cancel` on its job in `destroy()` still switches the job off for every server. It can call `disarmHere` on the `job` service instead, which is a `DbJobAdapter` where jobs are stored in the database. Take that service in a `kernel:ready` hook that the plugin registers in `start()`, and keep it for `destroy()`. The method is not part of `IJobService`, and the in-memory job services do not have it: check that it is there, and call `cancel` where it is not.
