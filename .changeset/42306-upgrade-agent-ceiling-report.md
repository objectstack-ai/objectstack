---
'@objectstack/plugin-security': patch
---

feat(plugin-security): the access upgrade report names package-shipped permission sets above the AI ceiling that an AI service account holds

Clause-②: yes
Metadata-protocol: none

A package upgrade can bring a permission set it ships over the AI agent ceiling (View All, Modify All, View All Fields, the destructive class, a system permission or an admin scope) while an AI service account holds that set, directly or through a position. The upgrade is not refused and not held for confirmation; the clamp at evaluation still keeps those items from the account. The access upgrade report run at startup now reports it as a seventh finding class, `agentCeilingClamps`: each entry names the set, its package, the clamped items, the AI service accounts holding it (and how), and the remedy (`readScope: 'org'` on the object, which the clamp keeps). The class appears in the startup log, in the `security.access_upgrade` notification to administrators (one listed item per set, in every language the package ships, and a new `counts.agentCeilingClamps` variable), and in that notification's event under Setup, Notifications, Notification Events.

The marketplace door's pre-write access check (`security.accessUpgradeCheck`) does not read this class, so an upgrade is never refused on it. `AccessUpgradeReport` gains the `agentCeilingClamps` member; `accessUpgradeDelta` takes a report without it and always answers it empty.
