---
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

fix(fields): a key typed in a long line-items grid appears at once, whatever the number of lines

Clause-②: no
Metadata-protocol: none

Typing in one cell of an editable line grid drew every line of the grid again, and a closed unit-of-measure cell built its whole list of units on each of those draws. With 500 lines a key took about a third of a second to appear, on a record page and in a form alike. A key now draws the line it was typed in and no other, and a closed unit cell builds nothing. What the grid shows and what it saves are unchanged.

In a form opened as a full-height drawer or window, the Console's toaster also measured every control of the open form on every frame, for as long as it stood open. It now measures when the drawer or its content changes.
