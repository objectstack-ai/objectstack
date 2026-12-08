---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
---

fix(plugin-grid, plugin-detail): a phone card's subtitle wraps so no number is cut, and a related tab's card is not titled by the record it hangs under

Clause-②: no
Metadata-protocol: none

Who sees it: anyone reading a list of records as cards on a phone (below 768 px) — every list page and every enlarged related tab, since they share one card renderer.

- **Every phone card's subtitle (`@object-ui/plugin-grid`).** Before, the parts under the title (for example deal · quantity · total) shared one line that ended in an ellipsis. A number could be cut to `Quanti…` with its value hidden, and a cut value had no tooltip. Now the parts wrap onto further lines. A number, currency or percent part, its label included, is never cut. Only a text or lookup part that alone is wider than the card is truncated, and it carries its full text as a tooltip (`title`) and as `aria-label`. The table at desktop widths is unchanged.
- **A related tab's card title (`@object-ui/plugin-detail`, `@object-ui/plugin-grid`).** Before, a child whose name field repeats the parent titled every card with the parent's name: HotCRM's opportunity line items, whose name field mirrors the product, showed the product name on every card of a product's page. Now the child's declared name field still titles the card unless it repeats the parent: it is the key back to the parent, a formula that reads that key, or every loaded row carries the parent's title in it. Then the card is titled by the list's first column that is not the key back to the parent (the deal, in HotCRM's case), and the subtitle no longer repeats that column. The grid takes this as a new host prop, `cardTitleField`, which is not authored metadata. No metadata changes, and no app needs to change anything.
