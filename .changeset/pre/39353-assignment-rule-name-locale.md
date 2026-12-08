---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): an assignment rule whose name is not a machine name is refused in the caller's language

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who creates or renames an organization's assignment rule in Setup, or a client writing `sys_assignment_rule` through the data API, in a language other than English.

- **Before:** a name such as `网站线索` or `Web Leads` was refused by the save guard with an English sentence ("An assignment rule name is a machine name — …"), whatever the caller's language.
- **Now:** the name's shape is the declared `assignment_rule_name_shape` rule on `sys_assignment_rule`, so the same `400 VALIDATION_FAILED` answers with an `invalid_format` entry for `name` worded in the caller's locale, from the plugin's bundle, the way a queue's API name already is. The rule is unchanged: a lowercase letter, then lowercase letters, digits and underscores.
- The save guard still refuses a name an installed app's rule holds, and a name that is not text at all. When the same save is also refused for another field, the guard's refusal comes first, and the name's shape is reported once that field is fixed.
