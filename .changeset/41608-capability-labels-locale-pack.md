---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
---

fix(console): Setup names platform capabilities in the console's language

Clause-②: yes (widening)
Metadata-protocol: none

A permission set's system-functions tab (in Setup and in Studio) and a position's capability list now name each platform capability in the console's language, the way the capability picker already did. Before, both showed the English label the capability registry serves, so an administrator in a Chinese console read "Manage Users" beside Chinese text. A capability an app or an administrator declares keeps the label its declaration carries, and a granted name the registry does not serve still reads as itself.

`@object-ui/fields` gains two published exports, so its public surface widens: the one resolver all three surfaces use, `capabilityLabelOf(t, name, registryLabel)` and its hook form `useCapabilityLabel()`. A new test reads every shipped locale pack and fails when a platform capability has no label there, or carries the English text as its translation.

Capability descriptions are unchanged: they still show the registry's English text. No prop or metadata changed. Nothing to migrate.
