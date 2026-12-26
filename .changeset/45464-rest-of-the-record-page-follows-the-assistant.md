---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/react': patch
---

fix(ui): comments, attachments, tab numbers and list totals beside the chat show what the assistant changed

Clause-②: yes (widening)
Metadata-protocol: none

When the assistant left the record itself alone, some parts of the record page beside the chat still kept their old content until a reload. When the assistant's turn ends, these now follow too:

- comments, activity and attachments, which come with the one request the page already sends;
- the number on a closed tab whose list has a filter of its own or comes from a list view, counted again;
- the totals under a related list with more rows than the page has loaded, asked for again;
- a related list, a card of the reference rail or a line grid that failed to load, tried once more.

A turn that changed nothing still moves nothing on the page. The comment panel also drops a comment that was deleted meanwhile, when it reads again.

New public surface, all additive:

- `@object-ui/components`: `RelatedCountStore.recount(...)` counts a related list again and keeps the number on screen until the answer lands; `RelatedCountStore.isReading(...)` tells whether a read of that list is out.
- `@object-ui/react`: `readAgain(object?)` of `RelatedReaders` can ask only the parts that show a list of `object`.

Nothing to migrate.
