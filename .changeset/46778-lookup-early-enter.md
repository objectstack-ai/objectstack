---
"@object-ui/fields": patch
---

Clause-②: no
Metadata-protocol: none

A lookup keeps an Enter that is pressed before its search has answered, so a scanned code chooses its record without a second Enter. When the answer to that very text arrives, the record is chosen if it is the only one that fits, or the only one with the text as its whole name or code; a code is a field that the referenced object declares `unique`, or its autonumber. When the answer says there are more records than it shows, only a code that matches exactly chooses, and not one that is unique within a company only. In every other case, and when the user does anything else first, the list stays open as before. This holds for a lookup in a form, in a line grid, in an editable list and in an action's parameter dialog.
