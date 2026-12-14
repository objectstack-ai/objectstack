---
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-grid': minor
---

fix(plugin-chatbot): a result table in a chat answer lays out by the room it has, and its phone card keeps every column

Clause-②: yes (widening)
Metadata-protocol: none

A result table inside a chat answer now picks its layout from the width of its own box, not the window. In the chat panel docked beside a wide window it used to draw the wide table, showing two of five columns with the rest behind a sideways scroll and a pager whose labels wrapped; below 768 px of its own width it now draws the card rows, with the compact card pager. A wide chat (the full-page conversation) keeps the table.

Each card of such a table shows every column the answer asked for: the record's title, then the other columns on the card's summary line, which wraps. Before, a card showed only the first two other columns, so on a phone the fifth column of a five-column answer was dropped.

The warning a refused `data-table` part logs is now development only in the Console's production build too; before, it was logged in production as well.

`@object-ui/plugin-grid`: `ObjectGrid` takes a new host prop, `cardShowsEveryField`. With it, the card's summary line draws every field of the card's body (`cardFields`, else `highlightFields`, else the shown columns) but the title, the amount and the status, instead of the first three (two for shown columns). Absent, nothing changes. It is a host prop, never authored metadata.
