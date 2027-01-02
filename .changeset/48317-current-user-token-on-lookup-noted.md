---
'@objectstack/core': patch
'@objectstack/mcp': patch
'@objectstack/service-analytics': patch
---

"My" filtered with `{current_user_id}` on a lookup that stores another record's id, such as an employee's, is no longer a plain 0: the answer says that no record has that id

Clause-②: yes (widening)
Metadata-protocol: none

An app that keeps people apart from logins stores an employee record in a field such as `claimant`, and the login in a field of that employee. `{"claimant": "{current_user_id}"}` compares the employee's id with the login and matches nothing. Sent as the login id itself, that filter already got a note; sent as the placeholder, it did not.

- `query_dataset`, `query_records`, `aggregate_records` and the preview of an unconfirmed `delete_records` now judge `{current_user_id}` on a reference field (`lookup`, `master_detail`, `user`, `tree`) as the id it stands for, and give the `notAnOption` entry and the `ifNotAnOption` text that the written-out id gets. The entry shows the placeholder as it was sent, never the id.
- A field that does hold the login, a lookup to the user object, gets no note.
- The filter that answers "my" goes through the field that holds the login: `{"claimant": {"user": "{current_user_id}"}}`.
- Every other placeholder is judged as before: `{current_org_id}`, the dates, the instants and the week key get no such note.
- The query runs on the filter as sent, and the rows and figures are what they were. The bound of three reads per referenced object stays; a right filter on `{current_user_id}` costs one of them.
- `@objectstack/core`: `ReferenceTargetReads.rowsBy` takes an optional third argument, `mark`, and answers in `_m` how many of a row's records match it too. A reader that ignores it still answers as before for every value but the placeholder.
