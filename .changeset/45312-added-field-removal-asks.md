---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: no
Metadata-protocol: none

App Studio now asks before a Save removes a field you added to an installed app's object, or changes its type, as it already did for an object of a package you can edit. The question names each field; Cancel sends nothing and keeps your edit on the page. A Save that loses nothing asks nothing. The sentences of the question also say what really happens, for both kinds of object: the values of a removed field no longer show on any record, unless a field with the same API name is added again, and after a type change the stored values may not fit the new type. Before, they said that the values were removed, or might be converted or cleared. (objectstack#45312)
