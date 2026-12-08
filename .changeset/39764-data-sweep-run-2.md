---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/platform-objects': patch
---

fix(data): weekly data sweep, run 2

Clause-②: no
Metadata-protocol: none

- **Working-calendar exception dates (`@objectstack/objectql`).** An exception create the write hooks cannot read for (a write that runs in no organization outside `single`, or a record naming an organization other than the one the write runs in, the shape of a seed load that pins no organization in an install with several) is now refused on `calendar` with its own reason: the date's organization could not be determined, so name it on the record and write it under that organization. It used to get the calendar-of-its-own-organization sentence, which sent authors to check the calendar. The foreign-calendar and missing-calendar refusals keep their one shared reason, word for word. Still `400 VALIDATION_FAILED`, field code `invalid_value`.
- **Datasource and connector saves (`@objectstack/metadata-protocol`).** The `withheld-key-dropped` advisory's message no longer says nothing at runtime read the dropped value or that the row holds nothing there: after a datasource changes driver the old driver's credential was read at runtime, and the row may hold what the author sent at that position (a new URL). The rule id, path and severity are unchanged.
- **Standard unit names (`@objectstack/platform-objects`).** Each translated `messages.standardUnit<CODE>` name records the digest of the English base it was translated from. When `STANDARD_UNIT_NAMES` in `@objectstack/spec` changes a name, the translated bundles serve the new English name for it until that locale is re-translated, instead of the old translation with no flag, the same rule the other hand-authored bundle sections follow.
