---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@objectstack/platform-objects': patch
'@objectstack/runtime': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-messaging': patch
'@objectstack/service-storage': patch
---

The console shows the name, not the internal id or the stored value, where it knows the name.

- **Hover text.** Where a person, record, object, approver, queue, setting or sharing rule is named, its tooltip no longer shows the id behind the name: on the approval request page and inbox, the lists of approval requests, approval actions and record shares, the audit log and the header of any record page. The tooltips on a flow's step kinds and trigger in Studio no longer show stored values such as `record_change`. An id still shows where nothing names it.
- **Flow runs** lists each flow by its label, in the reader's language where the app translates it. The machine name appears only when two flows share a label.
- **Datasources.** The built-in database is called "Default database" in the reader's language, and a datasource says it is "defined in code" or "added here". `GET /datasources` no longer invents the label `Default` for a host that gave none.
- **Notification delivery** lists the recipient by name. A delivery to an address with no user shows it in the new computed field `recipient_address`.
- **Knowledge sync state** names each source by its label, kept in the new field `source_label`. The row of a source registered before this release gets it at the next start, and a label changed later is written as soon as the source is registered again.
- **Studio** names the object in the list of views, and a create page says in plain words why its type can be changed. The description of the attachments permission no longer names `sys_attachment`.

Clause-②: yes (widening)
Metadata-protocol: none
