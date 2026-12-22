---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

Clause-②: no
Metadata-protocol: none

More pages show times by the workspace's time zone instead of the browser's (objectstack#43356).

- These now read the same moment as the lists and Setup pages beside them: when a person's Slack account was linked, since when the runtime is connected to the cloud, a flow run's start, when an approval request was submitted, the times and day headings of the AI conversation list, the day a file was attached, and the times in a record's change history.
- On an organization's Members and Invitations pages, the day a person joined and the day an invitation ends are the organization's day, so they can differ by one from the day shown before. The zone is read again when one of these pages makes an organization active that the session was not in, the first one included.
- Those two days, and the day of an older approval request or AI conversation, are now written as list columns write a date (`Jan 1, 2027`).
- In locales written on a 24-hour clock, the times to the second use the 12-hour clock of the `datetime` columns.
- The list of your organizations and the page that accepts an invitation open before an organization is chosen, so they stay in the browser's time zone.
