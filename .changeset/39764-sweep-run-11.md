---
'@objectstack/objectql': patch
'@objectstack/service-analytics': patch
---

fix(objectql, service-analytics): the restore refusal for a record deleted mid-approval says the delete ended that approval; the read-scope identifier refusal names the read scope

Clause-②: no
Metadata-protocol: none

- **`@objectstack/objectql`.** A recycle-bin restore refused with `RESTORE_APPROVAL_CANCELLED` told the user "that approval was cancelled", which was wrong for one of its two shapes: a delete that came between two steps of an approval marks it abandoned, and cancels nothing. The message now says "the delete ended that approval", the wording the error-code docs and the client's JSDoc already use. The code, the status and the rest of the sentence are unchanged.
- **`@objectstack/service-analytics`.** On MySQL, a read scope whose identifiers cannot be quoted (an unterminated token) was refused with the statement exit's sentence wrapped in a second tag: `[read-scope-sql] [analytics] the compiled statement has …`. It now reads `[read-scope-sql] the compiled read scope has an unterminated TOKEN at offset N, so its identifiers cannot be quoted for MySQL; the query was NOT run (fail-closed).` The code (`READ_SCOPE_COMPILE_FAILED`) and status (500) are unchanged, and a thrown value that is not an `Error` is now reported by its string form instead of as `undefined`. The header of the identifier-quote module now says what its walk does: its comment arms are ANSI's, not MySQL's, and its rule that a double-quoted token is an identifier rests on the cube column-reference rule and the in-repo driver hook.
