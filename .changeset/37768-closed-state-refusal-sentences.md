---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/service-storage': patch
---

feat(spec,objectql): the closed-state refusal's own sentences, in every locale (ADR-0162 D8)

Clause-②: yes (widening: new keys in the published Operation Message Catalog and the upload-link copy; contract-review-tier review owed)
Metadata-protocol: none

A write refused because a record is in a closed state (`409 RECORD_LOCKED`, ADR-0162) now tells the person what happened in their own language, instead of the developer sentence that named objects by their API names.

- **New catalog keys** in `BUILTIN_OPERATION_MESSAGES`, in every locale the catalog carries (en, zh-CN, ja-JP, es-ES), overridable per deployment under `errors.<key>` like every other key: `record_closed` with its `_unlabeled`, `_untitled` and `_opaque` forms, and `record_closed_delete_blocked` with its `_untitled` and `_opaque` forms. English, for example: "Invoice 'Northwind March' is closed, so it and its lines can no longer be changed or deleted", and "Customer 'Contoso Holdings' cannot be deleted: deleting it would also remove a closed Invoice or one of its lines".
- **The engine words the refusal from them.** The title is the one the writer would be served under its own field permissions (readable and queryable); when it is not, the sentence names the object's label only. A line's write names its master by label alone. A delete refused for what it would also remove names the record asked to be deleted and the label of the object in the way, and drops the title when the delete names many records. No sentence carries a record id, an API name or a state value.
- **On the error**: `userMessage` and the wire's `error` carry the sentence; `message` reads `RECORD_LOCKED: ` followed by the sentence, as the approval lock's refusal does; the developer sentence moves to `developerMessage`, which the REST layer does not relay. A refusal that could not judge the write keeps the developer sentence and sets no `userMessage`.
- **Upload-link page**: a closed-state sentence (`recordClosed`) in each of its 11 languages. The page still answers `RECORD_LOCKED` with the approval sentence; choosing between the two by the lock's reason comes later.
