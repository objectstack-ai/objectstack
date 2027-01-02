---
"@object-ui/app-shell": patch
---

fix(app-shell): creating a record from inside another create window keeps the first window

Clause-②: no
Metadata-protocol: none

In a create form, *Create new* in a lookup opens the form of the record to add. Using *Create new* again inside that form replaced it: the first form was gone with everything typed in it, and a message said that the action had worked. Now the second form opens over the first. When it closes, the first is there again as it was left, and the record just created is chosen in its lookup. This holds at any depth, on a computer and on a phone.

Cancel, Escape and a press outside close the top form alone. So does the browser's or the phone's Back, which used to close the form at the bottom.
