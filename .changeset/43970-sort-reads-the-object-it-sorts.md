---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a sort by a related record's field, and a page block's sort by a field its object lacks, are refused at save

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-ui/rules/list-views.md` already says that `sort` takes no dotted name; `content/docs/deployment/validating-metadata.mdx` carries the rule

<!-- adr-0087: registered sort-by-a-dotted-path-refused, page-block-sort-judged-by-data-object -->

**BREAKING** accept-set narrowing, in `os validate`, `os lint` and `os build` and where a view, object or page is saved live or published. The metadata loads as before; its next save or publish is refused.

- **A `sort` by a field of a related record** (`account.name`) is an error, `list-view-field-dotted`, on every list view and every stored page sort. The server sorts by the object's own columns only and answers `400 INVALID_SORT`: a page block showed an error in place of its records, and a list opened in another order while its toolbar named the sort. A list view had a warning; a page had nothing. On a page, a path whose first part is no field of the object is `page-field-unknown`.
- **The `sort` of an `object-grid`, `object-gantt` or `object-map` that names its object in `data.object`** is checked against that object. A field it lacks is `page-field-unknown`, as it already was in the block's `columns`.
- **`staticData` a block does not read** no longer switches its checks off: a grid, gantt, map or tree reads an object named in `data` before it.

A dotted `rowColor.field` stays a warning: the list opens, and only its colours are missing.

Fix: sort by a field of the object the list shows. To order by a value of the related record, store that value in a field of the object and sort by it. `os migrate meta --from 18` lists both entries.
