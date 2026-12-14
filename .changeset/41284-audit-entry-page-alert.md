---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): an audit log entry page whose values are held back says so

Clause-②: no
Metadata-protocol: none

The `sys_audit_log` entry page (`sys_audit_log_detail`) now shows an info banner on a create, update or delete row that is served with neither `old_value` nor `new_value`. That is the row the ledger's read gate serves when the object it is about is not available in this environment: its values are withheld, the Changes section is then empty and hidden, and the Old / New columns of the "Changes to the same record" list are blank. The banner carries the same sentence as the Setup Audit Log drawer: the object is not available in this environment, so the values recorded on this row are not shown, and they remain stored in the audit log. It names no value, and every row served with its values (a create row's `null` old value included, and a row narrowed by field permissions) renders as before.

The banner is drawn on the authored full page, which the Console uses on desktop widths. On a phone, and in a drawer or split pane, the Console draws the standard record page, which does not carry it.
