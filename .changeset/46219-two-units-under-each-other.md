---
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
---

Clause-②: no
Metadata-protocol: none

Two business units can no longer be stored as each other's parent in two cases that were still open.

- Seed data. An app or a package whose seed data puts two units under each other is refused while the server starts, with the sentence a person gets. The server starts and both units are stored. The parent that closes the loop is left empty, and the log says so at `error`. The refusal was in force only after the start, so such a loop was stored without a word.
- Two changes at the same moment. Where the database has row locks (PostgreSQL, MySQL), a change of a unit's parent waits for another one in the same organization. The one that comes second is judged against the tree the first one left, and is refused with `400 VALIDATION_FAILED` on `parent_business_unit_id` when it would close a loop. Before, both were stored.

If your seed data holds such a loop: on a new database the start logs the refusal, and one of the units has no parent. A database that has the loop already starts as before and keeps it, because a unit that is there is skipped or saved with the parent it has. To repair it, set Parent Business Unit of one of the two units to a unit that is not below it, or leave it empty, and take the same parent out of the seed data.

A save that leaves the parent alone sends no more statements than before, and neither does a change of parent: the lock on the organization was already taken in the same write, only after the check.
