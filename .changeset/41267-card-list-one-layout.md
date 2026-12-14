---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): every card of one list draws one layout, whatever each row's status reads

Clause-②: no
Metadata-protocol: none

A grid card that follows `highlightFields` (or a host's `cardFields`, such as a result table in a chat answer) spreads its fields into labelled columns once it is wide enough. That width used to be measured on the card's text block, beside the row's own status chip and actions menu, so a card whose chip read a longer word ("Qualified") could fall under it while its neighbours ("New") spread: one table showed two layouts. Measured in the chat filling a 1440 px window, whose answer table is 638 px wide.

The width is now the card's own, which every card of one list shares, so all of them spread or none do. A card spreads once its inner width reaches 36rem (576 px), where it used to be 32rem of the narrower text block; the extra room covers the actions menu the card also holds, so the columns keep about the room they had. A phone's cards keep the one-line summary.
