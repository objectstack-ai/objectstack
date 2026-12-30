---
'@objectstack/service-job': patch
'@objectstack/trigger-schedule': patch
'@objectstack/platform-objects': patch
'@objectstack/core': patch
'@objectstack/service-automation': patch
---

fix(job): a server with scheduled work switched off no longer lists the jobs of the other servers as inactive

Clause-②: yes (widening)
Metadata-protocol: none

Servers that share a database share the list of background jobs. One that starts with `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false` marked every scheduled flow's job as inactive there, although another server ran it. The list then showed it as off, and **Run Again** was refused.

- Such a server now leaves `active` as it is and writes the new field `sys_job.held_off_since`. A server that schedules or runs the job empties it again.
- As before, the time in which a deployment kept its scheduled work off is not recorded as missed runs at the next start.
- On a deployment whose only server has the switch off, a scheduled flow's job now stays active in the list, and the new column **Held Off Since** says that nothing runs it. Deleting or disabling the flow there, or giving it another trigger, still switches its job off. **Run Again** answers there that the server has not loaded the job.
- New: `DbJobAdapter.standDown(name)`, and the optional `standDown` of `JobServiceSurface`. A job service without it is asked to cancel, as before.
