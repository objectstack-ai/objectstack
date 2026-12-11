---
'@object-ui/react': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
---

fix(ui): one shared, localized sentence for a write an object's API refuses

Clause-②: yes (widening)
Metadata-protocol: none

- `@object-ui/react` exports `apiMethodRefusalMessage(err, t, { change, object, label })`, with the types
  `RefusedChangeKind` and `ApiMethodRefusalInput`. For a `405 OBJECT_API_METHOD_NOT_ALLOWED` it answers a sentence in
  the user's language naming the object and the kind of change that could not be made (`create`, `update`, `delete`,
  or `link` for a related list's Add), followed by any `userMessage` the app marked for the user. Any other refusal
  answers `null`, so a surface keeps its own line. Before, a surface showed the server's English sentence for
  developers (`API operation 'create' is not allowed on object 'expense'`).
- `@object-ui/i18n` adds `errors.apiMethodRefused.create`, `.update` and `.delete` to every built-in language pack.
- `@object-ui/plugin-detail`: the related list's Add refusal now reads through the shared reader. What it shows is
  unchanged. The record page's inline-edit Save bar now shows the shared reader's `update` sentence for this refusal
  (for example, in zh-CN, `这里不能修改报销单记录：…`), naming the object by its label and marking no field, instead of
  the server's English sentence.

Additive only: no prop, metadata key or existing export changed. Nothing to migrate.
