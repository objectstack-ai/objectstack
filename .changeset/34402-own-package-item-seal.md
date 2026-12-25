---
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

fix(metadata-protocol): a package saves, publishes, rolls back and deletes its own flow, page, app and other sealed items beside an unrelated package's same-named item

Clause-②: yes (widening)
Metadata-protocol: none

A package `hr` that saves its own item `X` of a sealed package-scoped type (a flow, action, hook, webhook, mapping, connector, app, page, dataset, analytics cube, book, tool, skill, agent, context pack or knowledge source) while a package `crm` it has no claim on ships `X` was refused `403 NOT_OVERRIDABLE`, "provided by a managed package and is sealed", as if it edited `crm`'s item. The reads already serve `hr`'s item at its own address (see the changeset `34402-own-package-item-reads`). Now the save, the draft save and the draft's publish land as `hr`'s own `X`, and `crm`'s `X` is unchanged and still sealed. Rolling it back, undoing it when a batch publish is refused, reverting the package commit that created it, deleting it and uninstalling `hr` judge it the same way: a delete removes it and says so, never "reset to artifact default", and an uninstall no longer leaves it behind with `PACKAGE_DELETE_PARTIAL` on a type with no overlay channel (flow, action, hook, webhook, mapping, connector, analytics cube, agent). A `_lock` still binds: `hr`'s own item stored with `no-delete` is refused `ITEM_LOCKED` at its delete, and a lock `crm` ships on its `X` binds `hr`'s `X` too. An item read at `hr`'s address no longer reports itself locked: its `editable` and `deletable` are the verdicts a save and a delete addressed to `hr` get, a permission set's included (its save already landed, #34226).

One verdict judges every door: the reads', the registry slot's and now the writes'. A write is `hr`'s own item when `hr` ships none of the name, is no shipper's customization pair, does not meet a shipper under the type's holders-meet rule (a package of the shipper's namespace, a package with no namespace), and, on a type a declared override applies to, does not depend on a shipper (ADR-0146 D2). A stored row whose body declares `overrides` is never an item of its own, so its removal keeps the seal. Every package that ships the name is judged.

Kept as before: every write that reaches a shipped item (one naming no package, one addressed to a shipper, to its customization pair, to a package of its namespace, to a package with no namespace or one the registry does not list, or a dependent's write on a type a declared override applies to; where a stack of several packages holds the shipped item itself, the namespace it is judged in is the one the stack declares, see the changeset `44079-own-item-beside-a-stacks-item`), and the code-only types (`job`, `sharing_rule`, `queue`, `assignment_rule`, `picklist`, `api`), which keep refusing such a save `NOT_OVERRIDABLE`.

The platform's own agents (`ask`, `build`, and the retired `data_chat` and `metadata_assistant`) keep one holder of their name in the own-item verdict: a package's stored row of one of those names is not a second holder, so a read of the platform agent naming no package serves it instead of refusing as ambiguous. `@objectstack/metadata-core` lists them in the new `PLATFORM_REQUESTED_READ_NAMES_BY_TYPE` (with `isPlatformRequestedReadName`), which only that verdict reads: two namespaces' packages that ship one of those agent names register as before, and a read from a caller package resolves them as before.

`@objectstack/objectql`: `SchemaRegistry#packagelessActionsAsideOf(name)` reads the package-less actions of a name kept on other owner keys, which the stored-row heal now asks instead of listing every action. Keep `@objectstack/objectql` and `@objectstack/metadata-protocol` at the same release: beside an older registry without the method, the heal skips the owner-key copies.
