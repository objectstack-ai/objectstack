---
'@objectstack/skills': patch
---

fix(skills): objectstack-data's validation rules list an option label in three more object positions as refused

Clause-②: no
Metadata-protocol: none

`rules/validation.md` § Option Values of `objectstack-data` still listed three positions among those that accept an option label with no finding. `os validate` and publish refuse each under `display-rule-option-label` since that rule was widened, so they move to the refused list: a line field's `uiReadonlyWhen` reading the header as `parent.F`; the `visibleWhen` / `disabledWhen` of a `userActions` `edit`, `delete` or `transfer` override; and the `inlineColumns` of a `relatedList: 'primary'` lookup, where a column that declares its own type is judged by its own `options`.

Still listed as accepted, each now named exactly: a `userActions` `create` or `import` override, the `inlineColumns` of any other lookup, the `options` an untyped column carries, a `parent.F` in `uiReadonlyWhen` where the line has no single header, and a form's or page's `visibleWhen`.

The file is no longer than before: the new items are paid for by tightening sentences elsewhere in it (the lead-in under the type table, the `P` tag and `record` / `previous` sentence, the unique index note, the `fields` line, the conditional shape paragraph and the delete note under Events). No rule is removed. Nothing an author can write changes.
