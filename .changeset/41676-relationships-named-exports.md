---
'@objectstack/skills': patch
---

docs(skills): the data skill's relationship examples export each object by name, as `os g object` writes it

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/relationships.md` showed its three object examples (the `master_detail` line item, the junction object, the `tree` category) as `export default ObjectSchema.create({ … })`. `os init` and `os g object` write a named export in PascalCase and no default, and the barrel re-exports that name (`export { InvoiceLineItem } from './invoice_line_item.object.js';`), so a file copied from those examples did not compile behind the generated barrel. The three examples now read `export const InvoiceLineItem`, `export const ProjectAssignment` and `export const Category`.

The file is no longer: the `Optional master` heading lost its subtitle, which the paragraph under it states, and a second `owner_id` gloss is gone. Nothing in the platform changes.
