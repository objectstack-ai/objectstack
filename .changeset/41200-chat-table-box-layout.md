---
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-grid': patch
---

fix(plugin-chatbot): a result table in a chat answer lays out by the room it has, and its phone card keeps every column

Clause-②: yes
Metadata-protocol: none

A result table inside a chat answer now picks its layout from the width of its own box, not the window: below 768 px of its own width it draws the card rows, with the compact card pager. Measured at a 1440 px window: in the chat panel docked beside the page the table's box is 367 px; it used to draw the wide table there, showing two of five columns with the rest behind a sideways scroll and a pager whose labels wrapped, and now draws cards. In the chat filling the window the box is 638 px; it used to draw the table with the fifth column cut off at the right edge, and now draws cards too. No chat layout measured gives the table 768 px, so in the chat the table layout is drawn only by a box at least that wide.

Each card of such a table shows every column the answer asked for: the record's title, then the other columns on the card's summary line, which wraps. Before, a card showed only the first two other columns, so on a phone the fifth column of a five-column answer was dropped.

The warning a refused `data-table` part logs is now development only in the Console's production build too; before, it was logged in production as well.

`@object-ui/plugin-grid`: `ObjectGrid` takes a new host prop, `cardShowsEveryField`. With it, the card's summary line draws every field of the card's body (`cardFields`, else `highlightFields`, else the shown columns) but the title, the amount and the status, instead of the first three (two for shown columns). Absent, nothing changes. It is a host prop, never authored metadata.
