---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): a flow's start condition can say "Status becomes Arrived"

Clause-②: no
Metadata-protocol: none

The condition builder could only say what a record holds now, so a flow that runs on an update and notifies when "Status equals Arrived" notified again at every later edit of that record.

- **becomes** and **changed** are new operators in the start condition of a flow that runs when a record is updated, or created or updated. A new condition on a single-choice field starts on "becomes". A record created with the value counts as "becomes", and a new record counts as "changed".
- "changed" does not count an empty text that a form stored as `''` over no value.
- A stored condition such as `status == 'arrived' && previous.status != 'arrived'` now opens as one row, and its text stays as it is until the row is edited.
- A flow already saved with "equals" keeps it. To stop its repeated notifications, choose "becomes" and save.
- The recipient field list of a notify step offers only fields that can name a person: a user, an email address, or a lookup to a user. A field that is already stored stays.
- The channels of a notify step show their names ("In-app", "Email") and not their codes.
