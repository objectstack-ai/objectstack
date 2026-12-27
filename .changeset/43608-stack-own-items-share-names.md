---
"@objectstack/objectql": patch
---

fix(objectql): a stack's own item may share a name with an app of another namespace

Clause-②: no
Metadata-protocol: none

A stack of several packages can keep items on its top level that none of its packages declares, such as an email template. Installing such a stack on a running server was refused with `NAMESPACE_CONFLICT` when an app of another namespace already used the item's name, and an app installed after the stack was refused the same way. A server that booted with both started, but logged a warning about the name.

The stack's own items are now judged in the namespace the stack declares, as an app's items are. Two different namespaces may each use the name, and the warning is gone. This covers every type that allows one holder of a name per namespace: actions, agents, APIs, connectors, datasets, email templates, flows, functions, import mappings, skills, tools and webhooks.

Still refused: a stack in the same namespace as the other holder, and a stack that declares no namespace. Permission sets and positions on a stack's top level are judged as before.
