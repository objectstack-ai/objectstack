---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(approvals): an approval step can let whoever may edit the record recall its request (`recallBy`)

Clause-②: yes (widening)
Metadata-protocol: added

A pending request locks its record, and only its submitter or an administrator could recall it. When the submitter was away, a colleague who needed the record had to find an administrator. The approval node now takes an optional `recallBy`:

- `submitter` (the default): as before.
- `record_editors`: also every person in the organization who may edit the record, by the platform's own permission check at that moment. An agent, a service account, a guest and an external member are never included. A request that was sent back stays with its submitter.

The colleague sees a Recall button on the record page. The Approvals tab tells them whom the record waits on and leaves out its Activity part, since they are not served the history. Before they recall, the API serves them the request's row alone, by its id and in the list of that one record: the row says `payload_withheld: true` and carries none of the record's values, and the history, comments and files are not served to them. `viewer.can_recall_as_editor` on a served request says that the caller may recall it this way.

After such a recall the submitter is told by `approval.recalled` who recalled it, in their language. As with every recall, the record goes back to its values before the save that started the approval, unless the node turns that off. The colleague then sees the whole request, its history included, as everyone who acted on a request does. An approver who may edit the record can recall the request too, in place of rejecting it. A request keeps the setting it was opened with. Studio's approval step shows the setting, in English and Chinese.

A flow that does not set it behaves as before.
