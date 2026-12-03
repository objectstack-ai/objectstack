---
'@objectstack/spec': minor
'@objectstack/skills': patch
---

feat(spec)!: a form no longer declares `subforms`; no form surface draws a form's own child tables, which the object's field groups place

Clause-②: yes (narrowing)

Metadata-protocol: narrowed

<!-- adr-0087: registered form-view-subforms-removed, ui-form-view-subforms-retired -->

**BREAKING** accept-set narrowing on the form surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.

The readers of a form's `subforms` were the console's New and Edit record surfaces, which copied it from the object's internal form view. Through 18.6.0 those surfaces drew the child tables a form listed. From 19.0.0 they load no form view (the `internal-record-forms-not-loaded` entry): a record's child tables come from the object alone, as its field groups place them. The page a form opened by name or by a public link gets never drew a child table, and the public submit route writes one record. So on 19 a form saved with `subforms` is accepted, served and drawn exactly as one without it.

- **FROM → TO.** `subforms: [{ childObject, … }]` on a form (a `form` item; a stored view's `form` and `formViews.<key>`; a form view item's `config`) → nothing on the form. A child table that should be entered with the record is placed on the parent object: a field group whose `relatedList` names the child, for example `{ key: 'lines', label: 'Lines', relatedList: 'order_line' }` in `fieldGroups`, or `'order_line.order'` when the child points at the parent more than once. Every New and Edit form of the object then draws the table at that group and saves the record and its rows together.
- **What an entry set beside `childObject`.** On the child's relationship field: `title` is `inlineTitle`, `columns` is `inlineColumns`, `amountField` is `inlineAmountField`. `totalField` has no twin there: a parent total is a `summary` field on the parent. `addLabel`, `minRows` and `maxRows` have none.
- **The one-line fix.** Delete `subforms` from the form. `os migrate meta --from 18` lists the edits for existing sources, and `--write` applies them. A stored `sys_metadata` row is converted when it is read (the `form-view-subforms-removed` conversion), so a form saved with the key keeps loading, and deleting it changes nothing a reader sees on 19.
- **Coming from 18.x.** A New or Edit form whose form view listed `subforms` drew those child tables through 18.6.0. On 19 it draws the child tables the object's field groups place. A child the form listed and no field group places is entered from the parent record's related list, not inside the parent's form, until a field group names it. The conversion cannot add that group: it would change every New and Edit form of the object, which is a decision about the object.
- **What the parse says.** "`form.subforms` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no renderer reads it: …", naming the field group's `relatedList`, at every form door (a `form` item, a stored view's `form` and `formViews.*`, a form view item record, a flattened form overlay) and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects the key at the authoring site.
- **Unchanged.** The React `ObjectForm` block still takes `subforms`: the react-tier contract now declares it on the block itself, with the entry's shape written out. The `object-master-detail-form` page block keeps its `details`. A field's `inlineColumns` and the related-list keys are not touched.

The retirement kit: the `retiredKey()` tombstone on `FormViewSchema` (the `form` item takes it by reference); the D2 conversion `form-view-subforms-removed` (protocol 19, retired from the load path, reaching `form`, `formViews.*`, form view items, flattened form overlays and `forms[]`, ordered after the move of a view's forms to `forms[]`); `RETIRED_KEYS_BY_MAJOR[19]` rows `ui/FormView:subforms` and `ui/Form:subforms`; the D3 entry `ui-form-view-subforms-retired`; the liveness row `form.json` `subforms`, now `dead`.

Also corrected: the protocol-19 D3 entry `master-detail-related-list-tab-by-default` said a form view that declares its own subforms still inlines what it declares. No form does, and the sentence is gone. The `split` form type's parse prescription pointed at the same key for a child grid beside the parent, and now names the field group's `relatedList`. `defineStack`'s inline-column check no longer walks a form's `subforms`, which the parse refuses first.

`@objectstack/skills`: `skills/objectstack-ui/references/react-blocks.md` is regenerated. `<ObjectForm>`'s `subforms` is listed as a binding prop from the block's overlay, with its entry shape, no longer as a data prop from the form schema.
