---
'@object-ui/app-shell': minor
'@objectstack/spec': minor
---

feat(app-shell): a param's `visible` can read the answer of the action's preflight

Clause-②: yes (widening)
Metadata-protocol: added

On an action that declares a `preflight`, a param's `visible` predicate now reads `preflight`: the answer the read selected, null until it arrives and when the read fails. `has(preflight.new_permissions) && size(preflight.new_permissions) > 0` shows a param only when the answer gives a reason to ask. A param the read's URL uses is judged without it. A param its `visible` hides is no longer submitted with the value the preflight seeds, which is what the key already declared. No new key and no change to stored metadata.
