---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: `display-rule-option-label` now also refuses a select-label comparand in a `form`'s section and field `visibleWhen`, a page component's `visibleWhen` and an `object-form` block's `customFields` predicates

Clause-②: yes (narrowing) — `display-rule-option-label` widens to the step 2 positions: a `form`'s section and field `visibleWhen`, a page component's `visibleWhen`, an object-form block's `customFields` `visibleWhen` / `readonlyWhen` / `requiredWhen`; precondition (ruling): the door reads the bound object's options at publish, else the dev reports back
Metadata-protocol: narrowed

<!-- adr-0087: registered form-page-predicates-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`confirmed`), never its label (`Confirmed`), and the form and the page evaluate these predicates against the form's values and the page's row, which hold option values, so a label comparand never matched: the form section, the form field or the page component was never shown, and the custom field was never read-only or required. Written with `!=` or a negated `in`, each held on every record. All published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `display-rule-option-label` as an error at these positions, and the metadata publish door refuses a `form` or `page` publish carrying one with `422 INVALID_METADATA`:
  - a `form` item's `sections[].visibleWhen` and `sections[].fields[].visibleWhen`, read as `record.FIELD` or `previous.FIELD` against the form's `object`;
  - a page component's `visibleWhen`, read as `record.FIELD` against the page's row object: a record page's `object`, an app page's `record` binding;
  - an `object-form` page block's `customFields[].visibleWhen`, `readonlyWhen` and `requiredWhen`, read as `record.FIELD` or `previous.FIELD` against the object the block binds (its `dataSource.object`, then its `objectName`).
  The finding names the field, the label written and the value to write.
- **Not refused:** a page with no row (a `home`, `utility` or list page, an app page with no `record` binding, a page drawn through `interfaceConfig.source`), a component nested under one that binds a row of its own (`dataSource`, `parentDataSource`), an `object-form` bound to no object, a field the form re-declares (a form field entry's own `options` or `type`, a `customFields` member), a bare form view in `views[]`, a `parent.FIELD` read, the membership spelling `'L' in FIELD`, a label that is also some option's value, a literal that is neither a label nor a value, a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, and a predicate in a dialect other than CEL. A form or page whose bound object is not among the objects the publish door carries is not judged there.
- **Stored metadata:** a stored form or page carrying the shape still loads and its predicate evaluates as before. Its next publish is refused, even for an unrelated edit, until the predicate compares the option value or is dropped.

| Before (refused now) | After |
|:--|:--|
| `sections: [{ visibleWhen: "record.status == 'Confirmed'", fields: [...] }]` on a `form` | `visibleWhen: "record.status == 'confirmed'"` |
| `{ type: 'record:details', visibleWhen: "record.status != 'Draft'" }` on a record page | `visibleWhen: "record.status != 'draft'"` |
| `customFields: [{ name: 'po', type: 'text', requiredWhen: "record.status == 'Confirmed'" }]` | `requiredWhen: "record.status == 'confirmed'"` |

Fix: rewrite the label literal to the option's value, as the refusal names it.
