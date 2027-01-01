---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(app-shell,console): an approval opened from Home or a notification links to its record, Home says who asks, and the count of waiting approvals follows a decision at once

Clause-②: no
Metadata-protocol: none

- **Open record.** A request opened from Home, the bell or a notification showed no "Open record" link until the page was reloaded, although the approver may read the record. It now shows on the first visit. An approver who may not read the record still sees no link.
- **Home.** Each approval on Home now names the person who submitted it, so two requests for records with the same title can be told apart.
- **The count.** The number beside Approvals, in the bell, in the phone's bottom bar and on Home, now follows a decision taken anywhere in the same tab: on the request's page, on the record's page, or from the approvals list. It used to keep the decided request for up to three minutes.
