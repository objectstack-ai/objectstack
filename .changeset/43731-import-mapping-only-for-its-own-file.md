---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): the import wizard applies a saved mapping by itself only to a file it can read

Clause-②: no
Metadata-protocol: none

When an object has exactly one saved import mapping, the wizard's mapping step opens with it applied. It did so for any file. A file with none of the mapping's source columns then failed on every row with "This field is required", although the automatic column matching would have mapped it.

- The mapping is now applied by itself only when the file has at least one of its source columns, and every required field it fills (for an update or upsert, every field of its match key) still has a source. Otherwise the step opens on automatic matching. This is decided for each file loaded, until the user chooses a mapping or the manual matching by hand.
- When a mapping is picked for a file that lacks some of its columns, the step names each missing column. Next is held only when a required field, or the match key of an update or upsert, has no source left. An upsert without its match key would have created a new record for every row.
- A header that differs from the mapping's source only in letter case or outer spaces is sent under the mapping's own spelling. The preview already showed such a column as mapped, but the server looks a source up by its exact spelling and dropped it.

No prop or metadata changed. Nothing to migrate.
