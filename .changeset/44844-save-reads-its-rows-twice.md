---
"@objectstack/metadata-protocol": patch
---

Clause-②: no
Metadata-protocol: none

Saving a draft in Studio and publishing it wait less for a hosted database. A
save used to ask for the item's own rows again for each question: is it locked,
does it exist already, which version is current, which package it belongs to. It
now reads them once before the write and once inside it. The number of the next
history entry is read from the newest entry alone; it used to be found by
reading the whole history of the environment on every save.
On a remote database, where every wait is a network round trip, a new draft went
from 25 waits to 14, a saved draft from 20 to 14 and a publish from 24 to 18 or
19.

The save's answers do not change, and neither do its refusals, apart from the
case below. A save or a publish that names no version compares with the item as
it stood when the request started, so a change another person makes in that
moment is refused with 409 `METADATA_CONFLICT` instead of replaced. A publish
whose draft was replaced in that moment is refused the same way, for one item and
for a whole package; publishing again takes the newer draft.
