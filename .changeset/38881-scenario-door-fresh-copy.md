---
'@objectstack/scenarios': patch
---

fix(scenarios): door mode runs an operation an earlier write would meet on a fresh copy of the published package, so a one-way status rule no longer leaves the operations after a transition unmeasured

Clause-②: no
Metadata-protocol: none

Scratch, template and ask modes already ran such an operation on a fresh seeded copy of the app. Door mode still wrote the moved rows back through the app's own doors, which the app's rules judge. On `invoice_with_line_items`, `send_invoice` moves `i3` from draft to sent; a build that declares a one-way status rule refused the write-back of `i3.status` with 400 `VALIDATION_FAILED`, and `remove_line`, `line_without_product`, `warehouse_reopens` and `remove_inv001_line` read `restore: … not measured`.

Door mode's build lives in the host's database, not in its project, so a host booted again from the project holds none of it. Its copy now boots the same blank host again with the authoring door on and publishes the person's package there the way the person published it: the same package created, every item the drafts review listed saved as a draft through the draft door with the body the run's host serves after the publish (read decorations stripped), and the drafts published. The copy is refused, and the operation is NOT MEASURED with the reason, when a door refuses a step or the copy does not serve the package's items exactly as the run's host does.

Measured on hosts booted from the workspace (`objectstack dev --fresh`) with an invoice build whose `status` is a one-way state machine: the copy served all five items exactly as the run's host, `_packageId` included, and the door-mode Run half measured all six operations (four boots); with the copy taken out, the same run left the four operations after `send_invoice` not measured on the 400 `VALIDATION_FAILED` write-back. Installing the served items as a manifest instead, as template mode's copy does, is refused unmanaged (422 `INSTALL_MODE_NOT_PERMITTED`: a manifest without `installModes` is managed only); with `installModes: ['unmanaged']` added it lands under another package (`com.scenario.<namespace>-copy`), and managed it lands with package provenance, so neither is the package the person published.

Each door-mode copy costs one boot, the sign-ins, a draft save per package item, a publish and a seed load, paid only before an operation an earlier write would meet. Nothing in the published `./runner` export changes.
