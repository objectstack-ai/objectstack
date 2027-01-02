---
'@objectstack/plugin-security': patch
'@objectstack/organizations': patch
---

fix(plugin-security): a seeded record that waits in a queue is no longer given to the administrator

Clause-②: no
Metadata-protocol: none

- An app's seeded record that an assignment rule puts in a queue now stays there, without an owner, until somebody claims it. It used to go to the first platform administrator. After a person put it back in its queue, the next server start gave it to the administrator again. This happened on production servers as well as under `os dev`.
- Seeded records that are in no queue still go to the administrator, as before.
- A record that an earlier start already gave to the administrator stays with them, because nothing stored tells it from a record they claimed. Release it to its queue, and it stays there.
- With separate organizations, the hand-over to a new organization's owner follows the same rule.
