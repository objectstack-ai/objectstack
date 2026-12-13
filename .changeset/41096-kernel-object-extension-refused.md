---
'@objectstack/metadata-protocol': minor
'@objectstack/spec': patch
---

fix(metadata-protocol)!: an object extension of a kernel object is refused at save, publish and restore

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #41136

<!-- adr-0087: registered object-extension-kernel-object-refused -->

**BREAKING** accept-set narrowing of the runtime `object_extension` save, publish and restore doors (Studio's add-field, `PUT /api/v1/meta/object_extension/TARGET?package=ID`, the MCP and AI authoring doors). An extension whose `extend` names an object a kernel package owns, a package whose manifest declares scope `system` or `cloud` (`sys_user`, `sys_session` and the other objects of plugin-auth, the platform objects package and the control plane), is now refused `400 VALIDATION_ERROR` at `extend`, with a sentence naming the object, its package and its scope. No switch restores the old behaviour.

- **Why.** No kernel object is customizable in this version (ADR-0146 D3). The doors asked only whether the target sat inside the writing package's dependency closure, and every platform object does, so any installed app's `.custom` pair could add a column to the users table: measured before the change, an extension of `sys_user` saved as a draft into `com.example.showcase.custom` answered 200, its publish 200, the column was created and a value was stored.
- **Still accepted.** An extension of an object of an installed app, and of a business package the platform delivers, which declares scope `project`: Tasks and Notes (`sys_task`, `sys_note`) and Workbench. A package shipped as code that lists an extension of a kernel object in its `objectExtensions` (plugin-auth on `sys_sso_provider`) is registered at boot and is not judged by these doors.
- **Stored rows.** A row already stored in the shape is not dropped when the stored rows load: it stays served, and the boot names it in one `error` line (`[metadata_kernel_object_extension]`) with the upgrade entry and the way out; its next save, publish or restore is refused. A row in a kernel package's own pair (`KERNEL_ID.custom`, which the 18.3.0 ensure door created) is served as it is until the kernel whitelist version re-identifies that pair (ADR-0146 D3), and its line asks for no move.

Fix: keep the data in an object of your own package with a lookup to the kernel object, or extend an object an installed app or a platform business package ships. `os migrate meta --from 18` lists the entry.
