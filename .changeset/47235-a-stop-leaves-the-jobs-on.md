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

A server that stops now takes these jobs off itself and leaves their rows as they are. A job that is really switched off or removed is still marked so.
