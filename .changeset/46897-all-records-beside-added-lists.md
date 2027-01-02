---
"@object-ui/app-shell": patch
---

An object that declares no list keeps "All records" when another package adds a list to it.

Clause-②: no
Metadata-protocol: none

- The generated "All records" used to be dropped as soon as any package added a list, and the object opened on that list. It now stays in the view switcher and the object opens on it; the added lists come after it, and so do lists saved in the environment.
- A list marked as the default still opens first, with "All records" beside it: one an administrator set as the default, or one an app declares as `list` in its source.
- An object with a list of its own, in its definition or from its own package, is as before.
- For an app whose list should open first on another package's object: name the object on the container and write the list as `list`, as in `defineView({ object: 'sys_email', list: { type: 'grid', columns: [...] } })`.
