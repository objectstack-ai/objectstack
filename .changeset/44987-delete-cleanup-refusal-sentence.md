---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/types': patch
---

fix(objectql): a delete refused while it clears references answers one sentence for the reader, in their language

Clause-②: yes (widening)
Metadata-protocol: none

Deleting a record clears the lookups that point at it. When a validation rule on a referencing record reads through a reference, it cannot be judged on that write, and the delete is refused. The answer's `error`, which the Console shows as it is, was the diagnosis written for the app's author, always in English. It is now a sentence from the operation message catalog, in the caller's language, naming the referencing object by its label: "This record cannot be deleted because Quote records still depend on it. Contact your administrator." A refused row of a bulk delete reads the same sentence.

- **The author's text is kept, word for word**, in `developerMessage`: on the thrown `ValidationError`, on the `400 VALIDATION_FAILED` body beside `error` (in `error.details` on a Hono door), and in the server log's "Update operation failed" and "Delete operation failed" lines. When the refusal comes back through a hook that an app writes as metadata, and that hook updates the referencing records during the clean-up, the answer has the sentence only: the diagnosis is in the log, on the "Update operation failed" line. A client that read the rule's name or the repair out of `error` reads it there. A row of a bulk answer carries no `developerMessage`, as before for `DELETE_RESTRICTED`; the log has it.
- **Unchanged:** which deletes are refused, the status, the code and `fields[].constraint`.
- **`@objectstack/spec`:** two new catalog keys, `delete_cleanup_refused` and `delete_cleanup_refused_opaque` (for an object with no label), in every built-in language. A deployment can override them as `errors.delete_cleanup_refused` and `errors.delete_cleanup_refused_opaque`.
- **`@objectstack/objectql`:** `ValidationError` and `FieldValidationError` take an optional `developerMessage`.
