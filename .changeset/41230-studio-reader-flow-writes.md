---
'@object-ui/app-shell': patch
---

fix(studio): a Studio reader is no longer offered flow and permission set edits the server refuses

Clause-②: no
Metadata-protocol: none

In App Studio, a person who may open Studio (`studio.access`) but does not hold "Manage Metadata" (`manage_metadata`) was offered writes on a writable package's flows and permission sets, and each one was refused when used.

For that person the designer now draws the flow read-only, as it already did on a read-only package: Delete flow is gone from the flow's ⋯ menu; the Enabled switch shows the flow's state but is disabled, and its tooltip says why; the canvas offers no Add node and no insert-node or add-connected-node handles; the node and connection panels open read-only with the same reason; and Customize is not offered on a read-only package's flow. A list of a writable package's items (flows, objects and the rest) offers no New, in its header or its empty state. A permission set's page offers no Edit name / label in its ⋯ menu (and draws no empty ⋯), its header no longer says "This app's objects · live on save", and a pending draft of the set is offered no Discard draft, nor a Discard on the AI-written draft's notice (the notice itself still shows). A person who holds "Manage Metadata" sees no change, except that Edit name / label is no longer offered on a permission set that cannot be saved there (a read-only or walled package's set, or one in an environment that does not let Studio write permission sets), where it used to open the name and label fields drawn disabled.

No request, verdict or stored value changes: the server refuses the same writes as before.
