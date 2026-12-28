---
'@objectstack/types': patch
'@objectstack/plugin-sharing': patch
'@objectstack/runtime': patch
'@object-ui/fields': patch
'@object-ui/console': patch
---

fix(sharing): a record opened by a share link shows a quantity with its unit

Clause-②: yes (widening)
Metadata-protocol: none

- **The unit beside the number.** A shared record drew `4` and `BOX_12`. It now draws `4 Box of 12`, and the field that holds the unit's code shows the unit's name. A quantity with one fixed unit (`unitMode: 'fixed'`) shows it too.
- **One new optional member in the answer.** Each field in the answer of `GET /share-links/:token/resolve` (`ShareLinkFieldDisplay` in `@objectstack/types`) may carry `unit: { code, label? }`: the unit this record's value is in, and its name in the request's language. Only a quantity and a field that holds a unit code carry it. A client that does not read it is unaffected.
- **Nothing the link does not share.** When the unit field is redacted, masked, or one the link's owner may not read, the quantity carries no `unit` and the page shows the number alone. An organization's own unit is named only when the link's owner may read the organization's units; a retired unit, or one without a readable name, shows its code.
- **`@object-ui/fields` exports `QuantityFace`**, the component that draws a quantity in a unit the caller already knows, without reading the units.
