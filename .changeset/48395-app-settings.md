---
"@objectstack/spec": minor
"@objectstack/service-settings": minor
"@objectstack/runtime": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
---

feat!: an app declares its own settings, and its scripts read them

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: follow-up, `skills/objectstack-platform/SKILL.md`, card #48612

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling or stored shape changes meaning: the new key and the new capability are additions, and what narrows is a namespace that plugin code may register. -->

An app package can carry `settings` in its manifest: switches and numbers with
a default and limits. The platform gives them a page under Setup, keeps one
value for each organization, and a hook, an action or a job reads them with
`ctx.settings.read()` under the new capability `settings.read`.

- Saved values stay through an update, a disable and an uninstall. A value that
  a new version no longer admits counts as the nearest allowed one, or as the
  default when the type changed; `outdatedValue` in the settings answer says
  what is saved.
- An app with `settings` names the release it needs in `engines.platform`, and
  cannot be installed as an editable copy or duplicated.
- An action of the app that an administrator customized still reads the app's
  settings.
- **BREAKING** for a plugin: settings namespaces that start with `app_` are kept
  for app packages. `SettingsService.registerManifest` refuses one from a plugin,
  so a server with such a plugin does not start until the plugin is changed.
  FROM `registerManifest({ namespace: 'app_mail', … })`
  TO `registerManifest({ namespace: 'acme_mail', … })`. Three things carry the
  name and change with it: the saved rows
  (in `sys_setting`, or `sys_platform_setting` for a platform-wide one:
  `UPDATE sys_setting SET namespace = 'acme_mail' WHERE namespace = 'app_mail'`),
  the variables an operator set (`OS_APP_MAIL_…` becomes `OS_ACME_MAIL_…`), and
  every reader that names the namespace. An encrypted value is bound to its
  namespace: clear it and save it again under the new one.
- A package body whose `settings` is no valid page is refused where it registers
  (`422 INVALID_METADATA`), at an install and at a start. Until now the key was
  taken there and ignored; no build wrote it.
- `defineStack` refuses `settings` in the manifest of a stack with `packages`
  where no package of that id carries the same ones, and `composeStacks` refuses
  to drop the `settings` of an input, because neither would have a page.
- `SettingsService` gains `unregisterManifest`, for the page of an app only, and `readAppSettings`.
