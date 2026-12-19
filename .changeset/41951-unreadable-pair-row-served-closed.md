---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): an access adjustment row whose stored body cannot be read is served closed at boot, never dropped

Clause-②: no — completes ADR-0168 D4.7 at hydration; no published accept set widens and no public surface is added
Metadata-protocol: none

An installed app's paired `.custom` package stores the customer's adjustments of the app's access: an `object_extension` row can set an object's default visibility, and a `position_extension` row can change the permission sets a position distributes. ADR-0168 D4.7 says that when such a row cannot be read, it is served in the closed direction and never falls back to the app's value, because the app's value could be wider than the customer's. Before this change, the boot did not do this for a row whose body could not be read at all:

- **An `object_extension` row** whose body was not JSON, or named no object (`extend`), was not registered. The object went back to the app's default visibility, which could be wider than the one the customer had set.
- **A `position_extension` row** with no `extend` made the boot's hydration refuse the row (`INVALID_METADATA`), and one whose body was not JSON was dropped. Either way the position distributed the app's sets again.

Now both rows are registered under the name they are stored under and served closed. The object is served `private` (owner-only). The position distributes no permission set, the app's own included, and the people who hold it still hold it. The boot completes, and one `error` line, tagged `[metadata_extension_unreadable]`, names the row, why it cannot be read, what is served and how to fix it. A row with no name names no target, so it is named and closes nothing. An object or position that no adjustment may target is served as declared, as for any adjustment.

The delete resync works the same way. When a row is deleted and a remaining row of the same object or position cannot be read, the remaining row still stands closed. The position's resync log line used to say the position was "served as if the row were absent". It now says that the row stands as unreadable. Deleting the unreadable row serves the app's value again.
