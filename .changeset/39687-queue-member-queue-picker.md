---
'@objectstack/plugin-sharing': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/cli': patch
---

feat(fields, plugin-sharing): a queue member's queue is picked from a list of queues by label, and the Queue Members list names each queue by its label

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator adding or editing a member under Setup → Queue Members, and anyone reading that list or a member's record page.

- **The Queue field on the queue-member form is now a picker.** It lists every queue the member can belong to — the queues an app declares and the organization's own queues — each by its label (维修组), and stores the queue's machine name (`weixiu_zu`), as before. It is the list the sharing-rule and assignment-rule forms already offer for a queue recipient.
- **The Queue Members list and a member's record page show the queue's label**, with the machine name in the tooltip. A name no queue holds any more is shown as the raw name, muted.
- **Nothing it took before is refused.** The column is still a text name of the same width. A stored name the list does not hold (a deleted queue, a list that could not be read) stays on the form and is kept when the form is saved. A console that cannot read both queue lists keeps the text box.
- `sys_queue_member.queue` declares `widget: 'queue-ref'`. `queue-ref` is a new field widget key (`field:queue-ref`, `@object-ui/fields`): the recipient picker with its kind fixed to `queue`, and its read face in `@object-ui/app-shell`. Like `recipient-picker`, it is a widget hint only, not a declarable field type: the form renderer passes it the data source, the inline grid editor leaves it to the record form, the action-param value-shape table lists it as hint-only, and the CLI's generated `KNOWN_SCHEMA_TYPES` gains `field:queue-ref`.
