---
'@objectstack/plugin-audit': patch
---

feat(plugin-audit): the audit log entry of an OAuth assistant's change shows the application's name beside its id

Clause-②: yes (widening)
Metadata-protocol: none

An audit log entry for a record that an assistant changed over OAuth held the application's client id and nothing to say which application that is. Its `metadata` now also carries `performed_by_client_name`, the application's name as it was when the entry was written, so the entry's page in Setup shows both without another lookup. When the name cannot be read, the entry is written as before, with the client id alone. Entries already written do not change, and neither do the entries for an action run, an export, a dataset query or a recycle-bin purge: those still carry the client id alone.

The package README's table of audit actions now lists every action the audit log can hold.
