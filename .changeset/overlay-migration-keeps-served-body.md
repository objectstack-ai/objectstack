---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the overlay migration keeps the body the item serves today

Clause-②: no
Metadata-protocol: none

`os migrate packageless-overlays --apply` collapses the stored customizations of one item into the base package's `.custom` pair. When an item has both a customization bound to the read-only base and a package-less one, the pair now receives the body the item serves today, in the order every read serves it: the row bound to the base ahead of the package-less row. The row bound to the base moves; the package-less row stays where it is, reported `failed` with the reason, and the next preview lists it `shadowed` with its ways out. When the row bound to the base is one the ceremony leaves in place, the package-less row of that item stays too.

What every read of the item serves is the same after `--apply` as before. Items with a single customization move exactly as before.
