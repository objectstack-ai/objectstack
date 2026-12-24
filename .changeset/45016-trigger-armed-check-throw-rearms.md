---
'@objectstack/service-automation': patch
---

fix(automation): a trigger that throws when asked whether it is armed no longer makes the re-sync report its flow as failed

Clause-②: no
Metadata-protocol: none

After a publish, the engine asks a trigger through `FlowTrigger.isArmed` whether an unchanged flow is still armed. A custom trigger that threw there made the re-sync log "failed to register flow" for a flow that was registered and well. The throw is now logged as the trigger's own, and the flow's trigger is stopped and started again, as for a trigger that answers `false`.

The documentation of `registerFlow`'s `keepUnchanged` option now says which triggers stay armed. A trigger that answers `isArmed` with `true` does, which the schedule and time-relative triggers can. A trigger without `isArmed`, such as the record-change and API triggers, is stopped and started with every reload. It also says that a flow left armed keeps the acting-organization rules its trigger read when it was armed, so a host that changes them on a running kernel reaches that flow the next time it is armed.
