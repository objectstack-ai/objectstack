---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

The last pages that wrote a day in the browser's time zone now write it in the workspace's (objectstack#43356).

- The day a marketplace package's version was published, and the day a sign-in method was linked on Linked Accounts, can differ by one from the day shown before.
- Linked Accounts writes that day in the workspace's display locale. It used the UI language.
- These days, and the day an invitation ends on the page that accepts it, are written as list columns write a date (`Jan 1, 2027`).
- The page that accepts an invitation opens before a workspace is known, so its day stays in the browser's time zone.
