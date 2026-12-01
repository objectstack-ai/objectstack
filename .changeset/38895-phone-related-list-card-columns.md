---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
---

fix(plugin-grid, plugin-detail): on a phone, a related tab's cards follow the relationship's columns and leave out the reference back to the page's record

Clause-②: yes (widening) — new optional member only: `ObjectGridComponentProps.cardFields` on `@object-ui/plugin-grid`; nothing removed or renamed
Metadata-protocol: none

On a phone, a record page's related tab draws each row as a card. Since 19.0.0-next.3 the card body read the child object's `highlightFields`, so the relationship's own `relatedListColumns` were ignored. The card also drew the lookup back to the record the page is showing: the same value on every card, and one the list never expands, so it showed as a raw id or an unresolved reference. A product's opportunity lines, for example, showed the product on every card and never the deal.

The card body now reads the relationship's `relatedListColumns` when they are declared, and the child's `highlightFields` otherwise. This is the same order the tab's table follows. The reference back to the page's record is left out. A lookup on the card is one the list expands, so it shows the record's name. Other lists keep the `highlightFields` card, and the desktop table is unchanged. No metadata change is needed.
