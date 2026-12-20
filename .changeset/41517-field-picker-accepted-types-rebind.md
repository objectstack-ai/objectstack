---
'@objectstack/spec': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': patch
---

feat(spec,studio): a field picker row declares the field types it accepts, so an agent's write-back Field picker lists only the fields a run can write; changing a form's bound object clears the picked fields the new object lacks

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `acceptedFieldTypes` is read by the Studio's metadata-form field pickers only; no skill teaches field-picker rows

A form field row (`FormFieldSchema`, the `*.metadata-form.ts` row and the form view field) may now declare `acceptedFieldTypes`, a non-empty list of field types. The Studio's `field-ref` and `field-multi` pickers offer only the bound object's fields of those types; a row without it offers every field, as before. A stored value of another type stays on screen, marked "(type not accepted here)", so the author sees it and can replace it. It filters what the picker offers only: the save door keeps its own type check.

```ts
{ field: 'field', widget: 'field-ref', dependsOn: 'object', acceptedFieldTypes: ['text', 'textarea', 'markdown'] }
```

The single `field-ref` picker also stops offering a column the platform injects and hides (`system` and `hidden`, such as `__search`, `organization_id`), in every form that draws it, as the `field-multi` add picker already did. Such a column is still accepted wherever it was, and one already stored stays shown in the picker.

Two forms declare it: the agent's write-back Field (`AGENT_WRITE_BACK_FIELD_TYPES`: text, textarea, markdown), which listed every field of the object, date, owner and lookup fields included, though publish refuses all but those three; and the context pack's body field (`AI_CONTEXT_BODY_FIELD_TYPES`).

Studio, every editor whose field pickers draw a bound object's fields (agent write-back, knowledge source, context pack, page): when the author picks another object, a picked field the new object does not have is cleared once that object's fields have loaded, and a list keeps only the fields the new object has. A field the new object also has stays. An item opened in the editor is never pruned: a saved value the object lacks stays shown as "(not in object)" until the author changes it. Nothing to migrate.
