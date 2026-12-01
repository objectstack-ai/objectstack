---
'@object-ui/app-shell': patch
---

fix(app-shell): binding an Object to a nav item no longer raises a false "does not match the spec" banner

Clause-②: no
Metadata-protocol: none

In an app's nav-item inspector, picking an Object showed a red "This metadata does not match the spec" banner naming an unrecognized `object` key, though the item saved clean. Switching an item's type did the same, naming every stale target key. The inspector cleared those keys by setting them to `undefined`. The save's JSON dropped them, but the editor's live check saw them as present. The inspector now removes a cleared key from the item. The banner shows only when the item that would be saved fails the spec.
