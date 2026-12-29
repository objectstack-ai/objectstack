---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a pick in a line grid whose every column gives its `type` follows the declared `lookupAutofill` pairs

Clause-②: no
Metadata-protocol: none

In the create and edit forms of a document, a line grid whose `formColumns` (or a page's `object-master-detail-form` `columns`) gave a `type` on every column did not see the `lookupAutofill` pairs its lookup fields declare. A pick copied the picked record's same-named fields only, so `[{ target: 'description', source: 'sku' }]` stored the product's own description, while the full form of the same line stored its SKU.

Such a grid now follows the pairs, as every other line grid and the full form do, under the pair's own overwrite rule: a pair with `overwrite: true` replaces a typed value there too. Labels, options, widths and everything else written on the columns stay as they are. No metadata has to change. To keep the old result, remove the pair from the lookup field.
