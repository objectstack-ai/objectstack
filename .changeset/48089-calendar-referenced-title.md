---
'@object-ui/plugin-calendar': patch
---

fix(ui): a calendar event titled by a related record never shows a stored id, and has the name that record gives itself

Clause-②: no
Metadata-protocol: none

- A calendar view whose title field points at another record names each event by that record's own name field. Before, only a few usual field names were looked for, and a record named by another field gave the event its own record's name instead.
- Where the reader may not read that record, or it is deleted, the event has its own record's name. Before, the stored id was the title. The heading of an event opened in a side panel follows the same rule, where it read `[object Object]` or the id.
- While the definitions that tell a name from an id are still loading, the grid is drawn without events, so no id shows for a moment as the page opens.
