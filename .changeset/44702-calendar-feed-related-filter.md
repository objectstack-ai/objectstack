---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): the calendar link of a view filtered by a field of a related record serves its events

Clause-②: no
Metadata-protocol: none

A person can save a calendar view of their own that is filtered by a field of a related record, such as "Account › Industry is Technology". The calendar on screen showed the right records, but the link made for that view answered `404` to every calendar app, because the feed asked the data engine the condition by its path, `account.industry`, which the engine refuses. The feed now asks it as the list does, as a condition on the related record, and serves the records the list shows.

The related record is read as the link's owner. A related record the owner cannot see matches nothing. The link still answers `404` when the owner may not read the related field or the related object, when the related object is closed to the data API (`enable.apiEnabled: false`, or `enable.apiMethods` without `list`), and when its package is switched off. The data API refuses the filter in the same cases. For a field the reader may not see, the list on screen leaves the condition out and says so; a calendar app cannot be told, so the feed never serves records the condition did not choose.

A view filtered by "is any of" on a field that holds several values, its own or the related record's, had the same dead link and is served now too, as the list shows it.

A link that was already made for such a view starts to serve; nobody has to make a new one. Every other filter is read as before, and one the feed cannot read still serves nothing.
