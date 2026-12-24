---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a sharing rule's condition is judged with the types of the columns the platform adds

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-formula/SKILL.md` already teaches that the build refuses a date ordered against a number, with no exception for a column the platform adds

<!-- adr-0087: registered sharing-rule-condition-injected-column-type-judged -->

**BREAKING** accept-set narrowing of `sharingRules[].condition` at `os validate`, `os lint` and `os build`. The check knew the names of the columns the platform adds to an object and not their types. It now reads them with the type the platform gives them, as every other condition already does, so a rule gets the finding a declared field of the same type gets.

- **Refused now (`expression-invalid`):** a date column the platform adds (`created_at`, `updated_at`, and `_sync_pulled_at` / `_sync_deleted_at` on a synced object) ordered with `<`, `<=`, `>` or `>=` against a number.
- **A warning now:** a text column the platform adds (`queue`, and the text `_sync_` columns of a synced object) ordered against a number.
- **Unchanged:** a condition over declared fields, a date column ordered against a date written as text, and equality. A condition the rule check already refused stays refused, and can carry this finding beside that one.

No stored rule is rewritten, and none is refused at boot.

FROM → TO:

- `record.created_at > 5` → `record.created_at > '2026-01-01'`. A sharing rule's condition takes no function call, so write the date itself.
- `record.queue > 5` → `record.queue == 'support'`, the queue's machine name.

Fix: write the date as text on the side that holds the number.
