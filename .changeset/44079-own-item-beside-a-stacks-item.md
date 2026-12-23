---
"@objectstack/metadata-protocol": patch
"@objectstack/objectql": patch
---

fix(metadata-protocol): a package may save its own item under a name a stack of another namespace uses

Clause-②: yes (widening)
Metadata-protocol: none

A stack of several packages can keep items on its own top level, beside its packages. When such an item used a name, saving an item of that name in a package of another namespace was refused with `NOT_OVERRIDABLE`: the server took the new item for a change to the stack's item. Beside an item of an ordinary package, the same save was accepted.

The save is now accepted, and each item stays in its own package. This covers agents, skills, flows, actions, pages, webhooks, import mappings, datasets and the other types whose items belong to a package. An item saved before the stack started to use the name is shown again after the restart; before, the stack's item was shown in its place.

Once two packages hold a name, reading it without naming a package answers a conflict (409) that lists both, as it already does beside an ordinary package. Before, that read gave the stack's item. A delete that names no package is refused too; before, for some types (such as pages, skills and datasets) it removed the other package's item. Name the package in the request.

Still refused: a package in the stack's own namespace, a package or a stack with no namespace, the stack's own customization package, and, for types that can be customized, a package that depends on the stack. Permission sets are judged as before.
