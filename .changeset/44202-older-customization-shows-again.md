---
"@objectstack/metadata-protocol": patch
"@object-ui/app-shell": patch
---

fix(metadata-protocol): a reset that brings an older customization back says so, and how to remove that one

Clause-②: no
Metadata-protocol: none

An item can hold two customizations: the one in use, in the app's `.custom` package, and an older one stored under no package. Resetting the item (`DELETE /api/v1/meta/TYPE/NAME`) removes the one in use, and the older one shows again. The answer said only that "its package-less row remains". It now says that the older customization is in effect again and how to remove it: for an app deployed as code, `os migrate packageless-overlays` and then the delete naming the `.custom` package; for an app edited in place, or a name two apps ship, the same delete once more, naming no package. The item page in Studio shows that answer when an item is still customized after a reset.

What a delete removes, its status and its codes are unchanged.
