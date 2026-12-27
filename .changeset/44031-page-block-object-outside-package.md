---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

feat(lint)!: a page whose block shows an object its package may not use is refused at the page save, and an object that exists nowhere is refused by `os validate` too (`page-object-outside-closure`, `page-object-unknown`)

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here

<!-- adr-0087: registered page-block-object-unresolved-refused -->

**BREAKING** accept-set narrowing at the page save (Studio, REST `PUT /api/v1/meta/page/NAME`, MCP) and in `os validate` / `os build` / `os lint`. A publish, a rollback, a move into a package, a package copy and an unmanaged import store a page through the same check.

- **Before.** A page in package A with a grid on an object of package B, which A does not declare, saved without a word, and none of the grid's columns, filters or sorts were checked. A wrong sort on it then failed each time the page was opened. A list view, a form, a flow trigger and a dataset were already refused for the same reference.
- **Refused now at the save** (`422 INVALID_METADATA`):
  - a save or publish into a package, when the object is not the package's own, not from a package its manifest declares in `dependencies`, and not a platform object: `page-object-outside-closure`. The message says which dependency to declare.
  - a save that names no package, when the object exists nowhere in the deployment: `page-object-unknown`.
- **One exception at the save, on a record page.** A related list, or an entry of a reference rail, on an object that no installed package holds still saves there, because the Console leaves it out of a record page. The whole list is left out, so the object of its Add picker and its `parentDataSource.object` are not checked then either. So the record page of an app can list an object of a module you have not installed. On any other page the same list is refused.
- **`os validate`, `os build` and `os lint`** report:
  - an error for an object that neither the stack, the platform nor any declared package can hold;
  - a warning when another package of the same artifact holds the object and the page's package does not declare it, because the next save of the page may be refused;
  - information only when the object may come from a package or plugin the command does not load. That never fails `--strict`.
- **Which names are checked.** The object of each block the field check knows; a line panel's `childObject` and `parentObject`; the Add picker's `object`; a related list's `parentDataSource.object`; a reference rail's entries; the page's own `object`; a list page's `interfaceConfig.source`; an app page's `record.object`. Each block gets one message for an object, and so do the page's own keys together: a list page made in Studio names its object at two of them. A block's fields are checked once its object is right.
- **Not judged.** A component type the check does not know, rows written into the page, a block that reads an API and names no object, a name filled in at render time (`{…}`), the blocks inside a `kind: 'html'` or `kind: 'react'` page's source, and, for the three commands, a stack that declares no object at all.
- **Copying a package.** The copy now writes the pages after the objects, so a page made before an object it shows is copied too.
- **Not changed.** What a package may use is the same. A customization package can name whatever its base package can. A stored page keeps loading and a draft still saves; only the next time it is written as active is it judged.

**What an author does.** FROM a manifest without the dependency TO `dependencies: { 'com.example.b': '^1.0.0' }`, when the page is right to show that object. Otherwise point the block at an object the package can use. In Studio, open the package's overview, its menu, "Edit package info", and add the package under "Dependencies"; then save the page again.

New exports of `@objectstack/lint`: `validatePageObjectBindings`, `PAGE_OBJECT_OUTSIDE_CLOSURE`, `PAGE_OBJECT_UNKNOWN`, and the types `PageObjectFinding` and `PageObjectBindingOptions`.
