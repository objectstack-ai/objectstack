---
'@object-ui/app-shell': patch
---

fix(console): a record page no longer reads its history and reaction objects' metadata one request each

Clause-②: no
Metadata-protocol: none

A record page with no declared record page read `sys_audit_log` (for a tracked object's field-change history) and `sys_comment_reaction` (for the discussion's reactions) by name, each in its own `GET /api/v1/meta/object/NAME` request, beside the one batched `?names=` read that already asks the record object's lookup targets. Both now ride that batched read: the route asks them in it, and the discussion joins it. On the dev CRM app a tracked record's full reload sends two fewer object-metadata requests (7 to 5). An object that read leaves out, absent or one the caller may not read, is no longer asked by name: its history stays off and the reactions take the path an absent object takes, as before. No metadata changed. Nothing to migrate.
