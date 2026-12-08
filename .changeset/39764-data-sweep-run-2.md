---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/platform-objects': patch
'@objectstack/service-datasource': patch
'@object-ui/plugin-kanban': patch
'@object-ui/fields': patch
---

fix(data): weekly data sweep, run 2

Clause-②: no
Metadata-protocol: none

- **Working-calendar exception dates (`@objectstack/objectql`).** An exception create the write hooks cannot read for (a write that runs in no organization outside `single`, or a record naming an organization other than the one the write runs in, the shape of a seed load that pins no organization in an install with several) is now refused on `calendar` with its own reason: the date's organization could not be determined, so name it on the record and write it under that organization. It used to get the calendar-of-its-own-organization sentence, which sent authors to check the calendar. The foreign-calendar and missing-calendar refusals keep their one shared reason, word for word. Still `400 VALIDATION_FAILED`, field code `invalid_value`.
- **Datasource and connector saves (`@objectstack/metadata-protocol`).** The `withheld-key-dropped` advisory's message no longer says nothing at runtime read the dropped value or that the row holds nothing there: after a datasource changes driver the old driver's credential was read at runtime, and the row may hold what the author sent at that position (a new URL). The rule id, path and severity are unchanged.
- **Standard unit names (`@objectstack/platform-objects`).** Each translated `messages.standardUnit<CODE>` name records the digest of the English base it was translated from. When `STANDARD_UNIT_NAMES` in `@objectstack/spec` changes a name, the translated bundles serve the new English name for it until that locale is re-translated, instead of the old translation with no flag, the same rule the other hand-authored bundle sections follow.
- **Datasource save registration (`@objectstack/service-datasource`).** A code comment now says what the registered datasource holds at each position a save dropped. No behaviour change.
- **Kanban swimlanes (`@object-ui/plugin-kanban`).** A swimlane field value stored as an empty text now sits in the `Uncategorized` row with the records that have no value, as the column lanes already put them in one lane. Before, those records got a row of their own and were also counted, unmarked, in `Uncategorized`'s whole count, so on a board holding a window of its query that count read too high (objectstack#38261).
- **Unit catalog read (`@object-ui/fields`).** The quantity display's read of the organization's units and decimal places keeps a refusal (`401` / `403`) for the session, but reads again after any other failure, which used to leave every code without its label or decimal places until a reload. A table past one page (2000 rows) is read page after page, where it used to stop at the first page in silence (objectstack#37472).
