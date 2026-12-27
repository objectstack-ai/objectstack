---
'@objectstack/objectql': patch
'@objectstack/spec': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(import): "Validate data" no longer refuses a blank that a hook of the app fills when the row is saved

The check before an import runs no hook, so it refused a row whose blank unit or required field a `beforeInsert` hook fills, and the import then saved that row. Where a hook the app declares runs before the write (`beforeInsert` or `beforeUpdate` for the object or for `*`, with automations on), a blank is now a warning on an accepted row. The import button offers the row, and the wizard names the fields the app may fill.

- Only a blank moves: `required`, `ERR_UNIT_CODE_REQUIRED` and `ERR_CURRENCY_CODE_REQUIRED` go from the row's `errors` to its `warnings` under the same code. A wrong value and an author's own validation rule are refused as before.
- An object without such a hook reports a blank as before. A hook registered in code by a plugin does not count.
- `ObjectQL.validate`, `validateData` and the `validate` of `@objectstack/verify` give the same answer. A test that expects `valid: false` for a blank field of an object with a `before` hook now reads `valid: true` and finds the field in `warnings`.

Clause-②: yes
Metadata-protocol: none
