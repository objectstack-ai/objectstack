---
"@objectstack/spec": patch
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

The Studio action editor offers an input's `checkAsCaller`, for an input that picks a record. Until now the exemption could only be written in the action's source.

Clause-②: no
Metadata-protocol: none

"Default (On)" stores no key: the action is refused when the person running it cannot see the record picked in that input. "Off" stores `checkAsCaller: false`: any record is accepted, and the action's own code must check it. Going back to "Default (On)" removes the key. The designer panel also shows the control on an input bound to a lookup, master-detail, user or tree field; the Details form offers the switch only on a param typed as a reference. In that form, a param not typed as a reference can only have the setting removed.
