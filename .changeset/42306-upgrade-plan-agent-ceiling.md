---
'@objectstack/plugin-security': patch
'@objectstack/objectql': patch
'@objectstack/cli': patch
---

feat: the package upgrade plan names the incoming permission sets above the AI ceiling that an AI service account holds

Clause-②: yes (widening)
Metadata-protocol: none

Before an upgrade installs, its plan now says which permission sets the incoming version ships that carry what the AI agent ceiling clears (View All, Modify All, View All Fields, the destructive class, a system permission or an admin scope) while an AI service account holds the set today, directly or through a position. Each entry names the set, its package, the items the ceiling clears, the AI service accounts (and how they hold it) and the remedy: set the object's `readScope` to `'org'` for the set, which the ceiling keeps. It is advice only: the upgrade is never refused or held for it, and the ceiling is still applied when the accounts are evaluated. After the upgrade, the access upgrade report run at startup reports the same finding.

- `@objectstack/plugin-security` registers the reading as the `security.agentCeilingPlan` service. It uses the same ceiling check and the same AI holder read as the startup report.
- `@objectstack/objectql`: the `manifest` service's `planUpgrade` asks that service when a plan is requested. Its answer's `environment` gains an optional `agentCeilingClamps` member. The member is absent when the runtime has no such service. It is `null` when the holders could not be read, so a failed read never looks like "no AI account holds it".
- `@objectstack/cli`: `os package install --dry-run` and `os deploy` print the class under "Permission sets above the AI ceiling that AI service accounts hold". When the holders could not be read, they print that instead.
