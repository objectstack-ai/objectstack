---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the new-queue form asks for the display name first, and a bad API name is refused in the caller's language

Clause-②: no
Metadata-protocol: none

`sys_queue` now declares its `label` field before `name`, so a create form asks for the name people read first. `name` is labelled "API Name" (zh-CN「API 名称」), the label the Console's object and field designers already use for a machine name.

A queue's API name must still start with a lowercase letter and use only lowercase letters, digits and underscores; nothing new is accepted or refused. The difference is who answers a bad one: the object's declared `queue_name_shape` format rule, which the engine words in the caller's locale from the plugin's translation bundle, in place of a fixed English sentence from the `sys_queue` beforeInsert hook. The refusal is still `400 VALIDATION_FAILED` with an `invalid_format` entry on `name`. A name an installed app already declares is still refused by the hook, in English.
