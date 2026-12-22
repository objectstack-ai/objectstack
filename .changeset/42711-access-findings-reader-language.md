---
'@objectstack/plugin-security': patch
'@objectstack/cloud-connection': patch
---

feat(marketplace): the access findings of an upgrade are said in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who upgrades a package from the Marketplace now reads its access findings in their own language: the sentence the notice after an upgrade gives, in each of the ten languages the platform ships beside English, with the app's translated labels. Before, the confirm dialog listed them in English for everyone. `POST /api/v1/marketplace/install-local` takes the language from the request's `Accept-Language`, which the Console already sends.

An English reader, a request that names no language and one that names a language with no pack get the English wording, unchanged. So does `os package install`, which names none.

The token that acknowledges the findings (`findingSet`, sent back as `confirmAccessUpgrade`) does not depend on the language.

`security.accessUpgradeCheck` takes an optional `locale` and then says each finding in `describe`; `describeAccessFindings` keeps a sentence it is given. `POST /api/v1/cloud-connection/install` forwards the reader's `Accept-Language` to the control plane.
