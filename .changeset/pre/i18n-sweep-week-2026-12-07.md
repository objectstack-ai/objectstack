---
'@objectstack/cli': patch
'@objectstack/spec': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

fix(i18n): weekly sweep: table-tag examples, a state-machine card named by labels, Studio rows for a package's own name

Clause-②: no
Metadata-protocol: none

- **`os i18n check` / `os i18n extract` help and the `II18nService` docs** show the platform locale table's tags (`zh-Hans`, `ja`, `es`) as the codes to write. A legacy spelling such as `zh-CN` is still accepted on read.
- **Docs metadata embed, state-machine card:** the subtitle names the object and the field by their labels in the reader's language (商机 · 阶段), not by API name (`crm_opportunity` · `stage`). An object or field with no label still shows its API name.
- **Studio › translation editor:** the table lists the package's own name and description (`packages.MANIFEST_ID.name` / `.description`) under the 软件包 group, so an admin can translate what Setup's package list and Studio's package switcher show without editing code. A typed value is saved into that group of the translation item. If the package list cannot be read, the rest of the table still draws.
