---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a calendar subscription shows the name of the record its title field points at, not the record's id

Clause-②: no
Metadata-protocol: none

- A calendar view whose title field points at another record (a lookup, master-detail, user or parent field) gave a subscription whose events were titled by that record's id. Each event now has the record's name, read as the owner of the link, in one query for the whole feed.
- Where the owner may not read that record or its name, or the record is deleted, neither its name nor its id is in the feed: the event has its own record's name. A field that holds several records does the same, as the calendar on screen does.
