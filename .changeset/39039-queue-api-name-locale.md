---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the new-queue form asks for the display name first, and a bad API name is refused in the caller's language

Clause-②: no
Metadata-protocol: none

`sys_queue` now declares its `label` field before `name`, so a create form asks for the name people read first. `name` is labelled "API Name" (zh-CN「API 名称」), the label the Console's object and field designers already use for a machine name.

A queue's API name must still start with a lowercase letter and use only lowercase letters, digits and underscores. Nothing new is accepted or refused (Clause-② no): every write refused before is still refused, still as `400 VALIDATION_FAILED`. Three things about the refusal's body move:

- A badly shaped name is refused by the object's declared `queue_name_shape` format rule, which the engine words in the caller's locale from the plugin's translation bundle. Before, the `sys_queue` beforeInsert hook answered with a fixed English sentence. The entry on `name` is still `invalid_format`. Its message is reworded and no longer ends with `(got "…")`.
- An absent, `null` or empty name, on insert or on an update that supplies an empty value, is now answered by the field's `required` check. The entry on `name` is `code: 'required'`; before, the hook answered `code: 'invalid_format'` with the English sentence.
- `fields[]` may now list more than one entry, for example a missing `label` beside a bad `name`. The hook threw on `name` alone.

A name an installed app already declares is still refused by the hook, in English, as `invalid_value`.
