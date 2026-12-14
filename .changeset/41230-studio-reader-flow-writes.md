---
'@object-ui/app-shell': patch
---

fix(studio): a Studio reader is no longer offered edits to a flow the server refuses

Clause-②: no
Metadata-protocol: none

In App Studio's flow designer, a person who may open Studio (`studio.access`) but does not hold "Manage Metadata" (`manage_metadata`) was offered the flow's writes on a writable package, and each one was refused when used.

For that person the designer now draws the flow read-only, as it already did on a read-only package: Delete flow is gone from the flow's ⋯ menu; the Enabled switch shows the flow's state but is disabled, and its tooltip says why; the canvas offers no Add node and no insert-node or add-connected-node handles; the node and connection panels open read-only with the same reason; and Customize is not offered on a read-only package's flow. A person who holds "Manage Metadata" sees no change.

No request, verdict or stored value changes: the server refuses the same writes as before.
