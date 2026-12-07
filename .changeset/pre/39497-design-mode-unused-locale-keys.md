---
'@object-ui/i18n': patch
---

Remove the eleven design-mode locale keys no code reads any more.

Clause-②: no
Metadata-protocol: none

`@object-ui/i18n`: the keys `designMode.pins.notListed`, `designMode.pins.pendingDraft`, `designMode.pins.pairNotWritable`, `designMode.recordTabs.entry`, `designMode.recordTabs.leaveUnsaved`, `designMode.recordTabs.saveFailed`, `designMode.recordTabs.notListed`, `designMode.recordTabs.pendingDraft`, `designMode.recordTabs.notWritable`, `designMode.recordTabs.adjustFieldGroups` and `designMode.recordTabs.pairNotWritable` are removed from every pack. The console no longer reads them: an object's header buttons, record tabs, field groups and highlights are saved as one change. Nothing to migrate.
