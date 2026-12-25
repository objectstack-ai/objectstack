---
"@objectstack/plugin-security": patch
---

Clause-②: no
Metadata-protocol: none

fix(plugin-security): explain access names the set whose row rule still applies beside View All

For a person who holds a View All set and a set with a row rule, the row rule still narrows a read or an export on
most objects. The explain answer said so, but its `rls` layer named no permission set. It now names the set whose row
rule narrows the records. On a private object, one with tenancy off, or one the sign-in library manages, the read
skips the rules for that person, and the layer names none, as before. What anyone can see does not change.
