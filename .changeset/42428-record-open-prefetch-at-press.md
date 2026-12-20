---
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/react': patch
'@object-ui/data-objectstack': patch
'@object-ui/types': patch
---

feat(console): a record opened from a list starts loading when the pointer goes down on its name, not after the click

Clause-②: yes (widening)
Metadata-protocol: none

Opening a record from a list used to send the record page's first request only after the click had navigated, so on a slow link the fields painted one full round trip after the click. The list now starts that same request earlier:

- **At the press.** A primary pointer going down on a record's name in a list asks the record page's first request at once; the click that follows opens the page, whose own request joins the one already on the wire, so one request goes out per open. A modifier press (a new tab) asks nothing.
- **On a hover.** A mouse that rests on a record's name for 150 ms asks it too. A mouse sweeping over a list keeps at most one such request on the wire: the newest row it rests on waits and goes once the one out answers, and a row it already left is not asked.
- **The record page's code** loads while a list is idle, so the first record opened from a list does not wait for it.

A list that opens nothing (navigation off, a list-only object) and one that opens records in a new tab ask nothing. Phones are unchanged (a record's name is not a link there). On a touch screen 768 px or wider a finger press on a name asks too, as a mouse press does; when that press turns into a scroll instead of an open, it has cost one read. Hover asks only for a mouse.

For renderer hosts: `RelatedRecordActionsValue` gains an optional `anticipateRecordOpen(objectName, recordId, intent)` member that the grid's record link calls with `'press'`, `'hover'` or `'leave'`; and a data source's optional `prefetchRecordPage` may now answer a promise that settles, never rejecting, once its read has answered. Hosts and data sources that leave either out behave as before.
