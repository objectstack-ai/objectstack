---
'@object-ui/plugin-kanban': patch
---

fix(kanban): a list view board laned by a text field draws a lane for a value whose records all sit past the first page

Clause-②: no
Metadata-protocol: none

A list view hands its kanban one page of the view's query. On a board laned by a text field, the grouped lane read already counted every value, but a value whose records all sat past the page got no lane: its records were counted and could not be found on the board. The board now draws that lane after the page's lanes, as it does for a lookup field, titled by the stored value itself, with its whole count, the "Cards not loaded" line and "Load more". A source with no grouped door, or a read that is refused or cut, draws the page's lanes only, as before. Boards laned by a number, boolean or date field still draw the page's lanes only. Nothing to migrate.
