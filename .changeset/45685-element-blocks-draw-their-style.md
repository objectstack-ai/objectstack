---
'@object-ui/components': patch
---

fix(components): `element:text`, `element:divider`, `element:image`, `element:button` and `element:number` draw the `style` of their node, as the `page:*` blocks do (#45685)

Clause-②: no
Metadata-protocol: none

`style: { fontSize: '5.5rem' }` on an `element:text` was accepted and dropped: the text kept the size of its variant. The five blocks now put the node's `style` on the element they draw. Where a node writes both, a property in `responsiveStyles` wins over the same property in `style`. An image whose `style` names a `height` takes that one over its `height` property.

A `style` that had no effect until now has one: a page that carries a forgotten `style` on one of these blocks may look different after the upgrade. Delete the key to keep the old look.
