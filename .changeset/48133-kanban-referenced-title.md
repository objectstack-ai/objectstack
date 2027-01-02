---
'@object-ui/core': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-calendar': patch
---

fix(ui): a kanban board whose card title points at another record opens, and names the card by that record

Clause-②: yes
Metadata-protocol: none

- A board whose `cardTitle` or `titleField` is a lookup or a person field opens. Before, the whole board was an error ("Objects are not valid as a React child") for everybody who may read the related record.
- Each card is named by the related record's own name field. Where the reader may not read that record, or it is deleted, the card has its own record's name; before, it showed the stored id. The heading of an opened card follows the same rule.
- `@object-ui/core` exports `recordTitleResolver` and `titleReferenceObject` (and the type `RecordTitleResolverOptions`): the naming rule the calendar follows, now one helper for both views. The calendar names its events as before.
