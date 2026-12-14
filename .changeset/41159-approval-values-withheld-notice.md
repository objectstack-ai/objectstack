---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): an approval request whose submitted values are withheld for now says so

Clause-②: yes (widening)
Metadata-protocol: none

When the approvals read serves a request with `payload_withheld: true` (its submitted values are not served to this reader for now), the request page's "As submitted" card now says the submitted values are temporarily unavailable, in place of the values, instead of drawing no values and no word. The approval decisions stay as they are. The inbox's detail pane and list drawer open the same request page, so they show the same notice. A request served without the member is drawn exactly as before. New key `approvalsInbox.snapshotWithheld` in every language pack. No prop or metadata changed. Nothing to migrate.
