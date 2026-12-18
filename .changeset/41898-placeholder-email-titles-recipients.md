---
'@object-ui/core': patch
'@object-ui/fields': patch
---

fix(ui): a placeholder email address never titles a record, labels a recipient or subtitles a person row

Clause-②: no
Metadata-protocol: none

A user with no real email address (a phone-only person, or an AI service account) is stored with a placeholder address on the reserved domain `placeholder.invalid`. Three more faces no longer draw it:

- **Record titles** (`getRecordDisplayName` and the helpers that share its emptiness rule, `recordDisplayValueAt`, `referencedRecordTitle` and `formatTitleTemplate`, in `@object-ui/core`): a placeholder address counts as empty on every rung, so a record is never titled by one. That covers an expanded reference's email fallback, an email field the title derivation lands on, a declared name field and a `titleFormat` placeholder. The ladder walks on to the next rung, then to `Record #<id>`.
- **Recipient labels** (`recipientCandidateLabel` in `@object-ui/fields`, used by the recipient picker and its read cell): a user with no name and only a placeholder address is labelled by its id.
- **Person subtitles** (`getPersonSubtitle` in `@object-ui/fields`, the secondary line of the people picker's rows, selection chips and user cell): a placeholder address is dropped like an empty value, and the other subtitle fields still show.

A real address is unchanged in all three. The stored values are not changed.
