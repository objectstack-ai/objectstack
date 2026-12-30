---
"@object-ui/data-objectstack": patch
---

fix(data-objectstack): a record opened some time after the mouse rested on its link shows its values of now

Clause-②: no
Metadata-protocol: none

The console reads a record ahead when the mouse rests on its link, when the link is pressed, and for the neighbours of the record in the pane. That answer was kept with no age limit, so a record somebody else changed meanwhile opened with its old values until Refresh. An answer older than 30 seconds, counted from the moment it arrived, is now read again when the record is opened. An open sooner than that is as fast as before and sends no second request. Answers read ahead are also dropped when the session, the organization or the language changes.
