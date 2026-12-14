---
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(metadata-protocol): a package's save of its own flow, page, app and other sealed package-scoped items lands beside another namespace's same-named item

Clause-②: yes
Metadata-protocol: none

A package that saves its own item of a sealed package-scoped type (a flow, action, hook, webhook, mapping, connector, app, page, dataset, analytics cube, book, tool, skill, context pack or knowledge source) under a name a package of another namespace also ships was refused `403 NOT_OVERRIDABLE`, "provided by a managed package and is sealed", as if it were editing the other package's item. Install already lets both namespaces ship the name (ADR-0150 D2). The save, the draft save and the draft's publish now land as the writing package's own item, and the other package's item is unchanged. Rolling that item back, undoing it when a batch publish is refused, and deleting it judge it the same way: a delete removes it and says so, never "reset to artifact default".

The seven code-only types (`job`, `sharing_rule`, `queue`, `assignment_rule`, `picklist`, `api`, `agent`), which allow no runtime create, now answer such a save as they answer a name no package ships: `403 NOT_CREATABLE`.

Every write that does override a shipped item is still refused as before: one naming no package, one addressed to the shipping package, one addressed to its customization pair, and one addressed to a package of the shipper's namespace. Only permission sets were judged this way before.

`bareNameHoldersMeet` moved from `@objectstack/objectql` to `@objectstack/metadata-core` so the metadata protocol asks the same predicate the install gate does; objectql still exports it under the same name.
