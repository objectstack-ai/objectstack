---
'@object-ui/i18n': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

fix(console): Setup describes platform capabilities in the console's language

Clause-②: yes (widening)
Metadata-protocol: none

The permission-set system-functions tab showed each platform capability's description in English in every locale. Every shipped locale pack now carries `capability.description.*` for the twelve platform capabilities, `@object-ui/fields` exports `capabilityDescriptionOf` and `useCapabilityDescription` beside the label resolver, and the tab and the capability picker's hover text read it. A capability an app declares keeps its own description.
