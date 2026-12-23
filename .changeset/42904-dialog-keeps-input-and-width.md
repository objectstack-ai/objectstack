---
'@object-ui/auth': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(console): an open dialog keeps what was typed when the session renews, and opens at its final width

Clause-②: yes (widening)
Metadata-protocol: none

An open create or edit dialog could go blank while someone was typing in it. When any API answer carried a renewed session token, the console read the session again, treated the unchanged person as a new one, reloaded their organization list and redrew the whole page, so the dialog came back empty. A renewal for the same person now leaves the page as it is. A person whose fields changed, or a different person, is still taken as before.

The New and Edit dialogs, and a create or edit an action opens, also opened narrow and widened a moment later on any object with more than six fields, because the dialog counted its fields only after reading the object's definition. The console already holds that definition when it opens the dialog and now hands it over, so the dialog has its final width from the first paint. `ModalForm` gains an optional `objectDef` prop for this; a host that does not pass it sees no change. No metadata changed. Nothing to migrate.
