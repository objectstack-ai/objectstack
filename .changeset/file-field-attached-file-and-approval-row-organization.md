---
'@objectstack/service-storage': patch
'@objectstack/plugin-approvals': patch
---

fix(storage, approvals): a file attached to records is not taken by a record's file field; an approval decision or comment row is written in its request's organization

Clause-②: no
Metadata-protocol: none

- **A file attached to records is not taken by a record's file field.** A file uploaded into the record attachments scope is read through the records it is attached to. A record write that names such a file in a file field the record does not already hold is now refused at the field, for every writer, system writes included, with the answer a write naming a file it may not reference already gets: `400 VALIDATION_FAILED`, one `invalid_value` entry naming the field. Upload the file for the field instead. A record that already holds such a file keeps it, and a save that writes it again is accepted.
- **An approval decision or comment row is written in its request's organization.** The row a decision or a comment records is written with the request's organization as the acting organization, so anything its attachments field makes of the attached files carries that organization too.
