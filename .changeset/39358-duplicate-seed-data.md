---
"@objectstack/metadata-protocol": patch
---

Clause-②: no
Metadata-protocol: none

Duplicating a package now copies its sample data exactly as written: a record value spelled like one of the package's object names is no longer changed in the copy, and a seed's `dependsOn` load order now points at the copy's objects, so the copy's sample data loads instead of being refused. Installing a package unmanaged under a new namespace now also points each seed's `dependsOn` at the copied objects.
