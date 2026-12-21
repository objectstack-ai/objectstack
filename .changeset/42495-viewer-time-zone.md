---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-form': patch
'@objectstack/spec': patch
---

feat(console): a control-plane host can show times in each viewer's own time zone

Clause-②: yes (widening)
Metadata-protocol: none

A host that serves `viewerTimeZone: true` in `GET /api/v1/runtime/config` makes the Console render every instant in the viewer's browser time zone instead of the zone `GET /api/v1/auth/me/localization` answers. It is meant for the cloud control plane, which has no workspace time zone and whose customers span zones. Currency and locale stay the served ones, and a `{today}` the Console itself resolves follows the zone shown. Values that must match the server keep the organization's zone, which `useLocalization()` now also answers as `organizationTimezone`: the zone a create form pre-fills in a required time-zone field, and the day an exchange-rate preview uses.

No other host changes: without the key, a workspace or environment Console renders in the workspace's time zone, else the deployment's default, as before. The `datetime` display contract in `@objectstack/spec` now names this one exception. `@object-ui/app-shell` exports `isViewerTimeZoneDeclared()`.
