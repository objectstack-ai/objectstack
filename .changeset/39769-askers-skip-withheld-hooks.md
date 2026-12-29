---
"@objectstack/objectql": patch
---

fix(objectql): the hooks of a switched-off package no longer refuse a bulk write or a read they do not run on

Clause-②: no
Metadata-protocol: none

While a package is switched off its object hooks do not run. These places in the engine still counted them, and no longer do:

- A bulk update or delete over the per-row hook limit (`ERR_BULK_PER_ROW_HOOK_LIMIT`) is no longer refused when the only hooks on the object belong to a package that is off. Below the limit, it no longer reads its rows for them.
- A read of the latest record per group is no longer refused (`INVALID_QUERY`) over an `afterFind` hook that is off.
- An import preview no longer accepts a row with a blank required field because a switched-off hook might fill it. The write refused that row already; the preview now says so first.
- A filter on a related object with such an `afterFind` hook can run as one statement again.
- A restore from the recycle bin prepares nothing for a `beforeRestore` or `afterRestore` hook that is off.

Another package's hook, a hook no package holds and a hook a plugin registers in code count as before, and a package that is switched on counts again from the next read or write. A bulk write that is running while the package is switched on does not run its hooks, unless other hooks on the object made the write read its rows.
