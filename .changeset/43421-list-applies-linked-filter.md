---
'@object-ui/app-shell': patch
---

fix(console): a link to the list already on screen applies its filter

Clause-②: no
Metadata-protocol: none

A link to the list a person is already looking at now opens the list it names, as it does in a new tab: the assistant's "Open all N in the list" answer beside a list, or any other in-page link that keeps the object and the view and carries another `uf_*` list state. The list shows the link's records and filter chip; a link whose filter names a field the object does not declare, or one this reader cannot read, is refused whole with the same notice a freshly opened link gives; Back returns to the list as it was before the link.

Before, only the address changed: the list kept its earlier filter and records, sent no new request and said nothing. The list's own changes (typing a search, editing the filter panel, sorting) still never reload it from the address.
