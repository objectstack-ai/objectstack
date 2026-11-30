---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package duplicate withdraws a copied flow action whose target flow it did not write

Clause-②: no
Metadata-protocol: none

`duplicatePackage` points every flow reference in a copied item at the copy's flow (a `subflow` / `map` step's `flowName`, a flow action's `target`, an `action:button` block whose `actionType` is `'flow'`). When that flow was not written — it is in `failed[]`, or it was taken back because a flow it calls failed — the close after the copy loop took back only the copied flows that called it. A copied flow action, or a page whose button runs that flow, stayed in `copied[]`, stored running a flow that exists nowhere, and answered 404 "flow not found" at run time.

Now every copied item that names such a flow at a flow reference site is taken back the same way: its address is put back as it was, it leaves `copied[]`, and it is reported in `failed[]` naming the flow and the site (for an action, "runs flow '...' through its flow action `target`"). The sites are the rename engine's own (one internal predicate the rename and the close share), so the close withdraws exactly what the rename rewrote as a flow name. A non-flow action whose `target` happens to spell the flow's name is not a flow reference and stays copied. Two consequences of "every site": a copied translation bundle whose `flows` labels name such a flow is taken back whole, its other labels with it; and a copied object whose inline flow action runs such a flow is taken back whole, while items that name that object (a view of it) stay copied, as they do today when the registry refuses a copied object. The unmanaged import with `targetNamespace` is all-or-nothing and is unchanged.

The fix for a caller: fix the flow named in `failed[]`, then duplicate again.
