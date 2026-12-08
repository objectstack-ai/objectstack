---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(console): the marketplace install dialog shows the control plane's default namespace, and README list items keep their wrapped lines

Clause-②: no
Metadata-protocol: none

Who sees it: an admin installing an unmanaged copy from the marketplace on an environment bound to the cloud, and anyone reading a package README whose list items wrap onto indented lines.

- **Before:** the unmanaged install dialog always said it could not read a default namespace and left the field empty, although the control plane had answered one (for example `baihebiz`). The console read `data.namespace`; the control plane answers `data.target_namespace`.
- **Now:** the dialog reads `data.target_namespace` and shows that value prefilled and editable. The "no default" hint appears only when the route refuses or the answer carries no such field.
- **Before:** a README bullet or numbered item written over several lines, the later lines indented, showed only its first line in the list; the rest printed as a separate paragraph below.
- **Now:** a following non-blank line indented at least to the item's text (2 spaces under `- ` or `* `, 3 under `1. `) continues the item, joined by a space. A blank line still ends the list, and an indented line that starts an item or another block is not joined.
