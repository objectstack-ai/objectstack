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
Skills-docs: follow-up, the page for app authors under `skills/` is its own card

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
- **BREAKING** for a plugin: settings namespaces that start with `app_` are kept for app
  packages. `SettingsService.registerManifest` refuses one from a plugin.
  FROM `registerManifest({ namespace: 'app_mail', … })`
  TO `registerManifest({ namespace: 'acme_mail', … })`, and rename the
  `namespace` of the rows saved in `sys_setting` with it.
- `SettingsService` gains `unregisterManifest` and `readAppSettings`.
