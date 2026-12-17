---
"@objectstack/spec": patch
---

`os migrate meta` field-related-list-placement conversion: a placed group whose key the parent's own `fieldGroups` hold no longer counts as naming the list (the conversion adds its own group), and where a `.custom` extension of the parent writes `fieldGroups` that name no list, no group is added and the notice says the list shows as a tab.
