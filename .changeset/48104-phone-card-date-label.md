---
'@object-ui/plugin-grid': patch
---

fix(ui): a date on a phone's list card carries its field's label

Clause-②: no
Metadata-protocol: none

- On a phone, a list draws each record as a card. A date, or a date and time, on that card now has its field's label before it, so a reader can tell which of the record's dates it is. Names, texts and badges stay without.
- The date is never cut: where the label and the date do not fit on one line, the date moves under its label.
