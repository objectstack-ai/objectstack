---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/react': patch
---

fix(ui): the related lists of a record page beside the chat show what the assistant changed

Clause-②: yes (widening)
Metadata-protocol: none

When the assistant added, changed or removed a related record and left the record on screen alone, the page beside the chat kept its old related lists until a reload. When the assistant's turn ends, the page now compares what it shows with what the server holds, and refreshes the parts that differ: a related list, the number on a closed tab, a card of the reference rail, a line grid. The other parts stay as they are, and a turn that changed nothing moves nothing on the page.

The page asks its record and its related lists in one request, the one it opens with. A list the reader sorted, filtered or scrolled on, and a line grid, send their own query again to compare.

New public surface, all additive:

- `@object-ui/react`: `useRelatedReader(reader)`, with which a part of a record page that shows related records lets the page ask whether it still shows what the server holds; `RelatedReadersContext` and `createRelatedReaders()`, the page's side of it; `sameRelatedRows(shown, read)`, which tells whether two answers show the same list. The types are `RelatedReader`, `RelatedReaders` and `RelatedRows`.

Nothing to migrate.
