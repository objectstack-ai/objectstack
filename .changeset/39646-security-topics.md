---
'@objectstack/plugin-security': patch
---

feat(plugin-security): the upgrade reports' notification topics read in the administrator's language and list the variables a template can use

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator writing a notification template, or a notification preference, for the two topics the upgrade reports raise (`security.access_upgrade`, `system.upgrade_impact`).

- **Before:** both topics were offered with an English name and description only, and with no variables, so the template form showed the generic ones.
- **Now:** the name and description of each topic, and the description of each variable, come from this package's own translation bundle in all eleven languages, with the English text as the fallback. Each topic lists the payload members its report sends as text: `title`, `body`, and each finding count under `counts` (for example `{{ counts.reEnablements }}`).
- Nothing changes in what the reports send or to whom.
