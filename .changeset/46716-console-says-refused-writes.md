---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
"@objectstack/service-automation": patch
---

feat(app-shell): the console says how many records a flow could not create, and why

Clause-②: yes (widening)
Metadata-protocol: none

The console tells the person who started a flow, or answered one of its screens, how many of its records were not created and why. A flow step that creates a list of records succeeds when some or all of them are refused, so the success toast alone read as if every record were there. A warning now stands beside it: "Records not created: 3 of 5", with the first refusal's reason, in all eleven languages.

A plugin's flow step that reports refused records with an error code the platform does not know keeps its counts in the run's answer and goes without the reason. Before, the whole entry was left out.
