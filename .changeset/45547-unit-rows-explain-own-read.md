---
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
---

feat(sharing): Explain access, a person's own shares and "Granted to Me" understand a grant to a business unit

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — `sys_record_share` rows are written by the platform, and no authored word changes

Third step of storing a sharing rule's grant to a business unit as one row for the unit (ADR-0170). **No server writes such a row yet**, so what follows about unit rows shows nothing new after this upgrade. Two things change at once, on the rows of today:

- Explain access names a stored sharing rule by its name, where it showed the rule's record id.
- "Granted to Me" has two more columns, the recipient's type and the recipient.

What a unit row does on these pages:

- A person who does not manage sharing reads, of `sys_record_share`, the rows that name them, the rows they granted, and now also a sharing rule's rows for one of their business units: `business_unit` for the units they are a member of, `unit_and_subordinates` for those and every unit above. If their units cannot be read, the first two kinds are served. This lists grants: a row for a unit is listed also on an object where grants to a business unit do not count, and Explain access says there that it gives nothing.
- **The answer to `recipient_id = <the caller's own id>` on `sys_record_share` widens**, over the data API and MCP too: it returns the rows that name the caller and the rows that reach them through a business unit. This is how "Granted to Me" shows both, for an administrator as well. A filter on another id, one inside `$or` or `$not`, one that also names `recipient_type: 'user'`, and a system read are answered as before. It follows the approvals inbox's "waiting on me" (#32442).
- Explain access says of a row for a business unit whether it admits the person, naming the sharing rule, the unit and its width, and why when it does not.
