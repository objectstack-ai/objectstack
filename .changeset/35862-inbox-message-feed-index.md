---
'@objectstack/service-messaging': patch
---

fix(service-messaging): the inbox bell's read of `sys_inbox_message` is served by a `(user_id, created_at)` index, and `user_id` is bounded at 255 characters

Clause-②: no
Metadata-protocol: none

Who sees it: every deployment, through the notification bell and the Home action centre, which read one user's newest inbox messages on every poll.

- **Before:** `sys_inbox_message` declared no index, so the read collected and sorted the user's whole inbox history on every poll. `user_id` had no `maxLength`, so on MySQL it was a `TEXT` column, which MySQL cannot index.
- **Now:** the object declares the plain index `(user_id, created_at)`, and `user_id` declares `maxLength: 255`, the width of the `sys_user` id it holds. A new table gets a `varchar(255)` column and the index.
- **Upgrading an existing MySQL database:** the schema sync never changes a column's type, so `user_id` stays `TEXT` and the boot logs that the index cannot be built. Run `os migrate plan`, then `os migrate apply`: the plan reports the column as a `narrow_varchar` entry, and the apply converts it to `varchar(255)` when every stored value fits, keeping NOT NULL and DEFAULT. The next boot creates the index. An artifact-pinned boot applies that entry itself. If a stored value is longer than 255 characters, the plan names the rows and the apply leaves the column as it is.
- **PostgreSQL and SQLite:** the next boot creates the index; an existing `text` column is left as it is, because both can index it.
