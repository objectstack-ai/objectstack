---
'@objectstack/service-datasource': patch
---

fix(service-datasource): an imported object carries the label its draft shows

Clause-②: no
Metadata-protocol: none

Importing a datasource table into a package with a namespace labelled the new object from its prefixed name, so the table `customers` read "Showcase Custom Customers" on menus and pages, while the draft of the same table read "Customers". The import now keeps the draft's label. When the caller sends its own object `name`, the label comes from that name without the package prefix: `wh_vip_customers` in the namespace `wh` reads "Vip Customers".

Objects that were already imported keep the label they have; edit it in Studio.
