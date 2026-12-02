---
'@object-ui/app-shell': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
---

fix(console): a closed record's page reads as closed, not as in approval, from the page's one request

Clause-②: no
Metadata-protocol: none

The record page now reads the data layer's lock for its Edit and Delete, and words the reason from its `lockReason`. It asks for that lock in the request it already sends when it opens (`POST /api/v1/data/{object}/{id}/page` with `dataLock: true`), so opening a record page is still one request. It no longer asks the approvals lock read for these affordances; the approvals panel and the header's approval tag keep reading it.

- A closed record (`lockReason: 'closed_state'`, its own state or its master's) shows Edit greyed with "This record is closed, so it can't be changed.", a "Closed" chip, and no Delete, for either `lockSource`. Its master-detail lines offer no New, Edit or Delete. A record that is closed and also held by an approval reads as closed.
- A record held by an approval behaves as before: its own approval keeps Delete, and a line of a held master does not.
- The answer is read above the caller's field permissions, so a reader who may not see the state field still gets the closed wording, and the page shows neither the field nor its value.
- When nothing on screen is a record page, the edit dialog opened over a list reads the record's lock through `GET /api/v1/data/{object}/{id}/lock` next to its approvals reads. The record page does the same when it re-reads after the record changes. Over its record page, the dialog reuses the page's answer and sends nothing.
- `RecordPagePayload` (`@object-ui/types`) declares the payload's `dataLock` part.
- New strings `detail.lockedClosed` and `detail.lockedClosedTooltip` in every console locale.
