---
'@objectstack/spec': patch
---

docs(spec): the picklist docblocks state how values are added to another package's shared list — `picklistExtensions` in code, or a stored `picklist_extension` item whose values end in `__c`

Clause-②: no
Metadata-protocol: none

Who sees it: a developer or an agent reading the `picklist` reference page, or the spec source, to learn who may add values to a shared option list. Two comments are rewritten; no schema, type, default or runtime behaviour changes.

- The module docblock of `data/picklist.zod.ts` (the lead of the `picklist` reference page) and the note above the `picklist` row in `kernel/metadata-plugin.zod.ts` said that a deployment appending values was "a later phase with its own admission", not declared. They now state the rule ADR-0146 D2 / D10 carry as amended 2026-12-04: a shared list is extended, never replaced; a writable package (the base's paired `.custom`, or any writable package whose dependency closure holds the list) adds values through a stored `picklist_extension` item, one per package per list, stored under the list's name, its body `PicklistExtensionSchema` unchanged; and every value such an item adds ends in `__c`, while the option's label stays free text.
- Unchanged: a code package still adds values through `picklistExtensions`; the `picklist` type still takes no runtime create and no overlay; no organization appends values.
- The `picklist_extension` type, its doors and its export are a separate change. This one describes the rule and adds nothing you can call.
