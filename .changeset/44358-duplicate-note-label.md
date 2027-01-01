---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the answer of a duplicate names each item by the title it has in the copy

Clause-②: no
Metadata-protocol: none

- `POST /packages/:id/duplicate` lists in `notes` the forms that lost their public link and the webhooks, flows and jobs that arrived switched off. The `label` of each was read from the source item, before the copy was renamed. A title that contains the API name of a copied object is renamed in the copy, so the Duplicate dialog named the item by a title that the copy does not have. The `label` is now the one that the copy has.
- The `publicLink` of a form is still the address that the source form keeps.
