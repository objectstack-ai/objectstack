---
'@objectstack/metadata-protocol': minor
'@objectstack/cloud-connection': minor
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a `.custom` package that is not the object's pair is refused when it writes the object's arrangement, at save and at install

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered non-pair-custom-arrangement-refused -->

**BREAKING** accept-set narrowing, shipped as `minor`, inside the 19 prerelease window: `fieldGroups`, `relatedLists` and `actionLayout` on an object extension exist only in `19.0.0-next.*`, so no stable release admits what is refused here. The schema is unchanged and no stored row is rewritten or refused at boot.

ADR-0146 D10 gives an extended object's whole arrangement to its paired `.custom` package. The registry merge already served only that pair; the doors judged the writer by its `.custom` suffix alone, so a `.custom` package that is not the object's pair was saved and installed, and then never applied (one boot-log line). The maintainer's ruling: 「保存和安装都拒绝」.

- **Refused.** The save, publish, restore and draft-promotion doors, and so a package duplicate, answer `400 VALIDATION_ERROR`; the marketplace install answers `422 VALIDATION_ERROR` with nothing installed or written. One issue per key; the first sentence names the object's pair (`pairsOf` of the object's owner, the lookup the merge serves by), or says the object has none. No error code is minted.
- **Still admitted.** The object's App pair; a per-package pair an earlier version created, on its own package's objects, while it is installed. At install the artifact is read first and the registry second, so a pair the same act delivers counts as installed, and a target whose owner neither knows is not judged by role.
- **Not judged (unchanged).** `os validate` / `os build` (they cannot read the installed packages; the suffix rule still applies), a code-defined stack booted without them, and a stack that names no package id: the merge skips the key and the boot log names it. Boot never refuses.
- **Exports.** `@objectstack/metadata-protocol`: `ExtensionArrangementSubject` gains an optional `pairsOf(object)`, and `ObjectExtensionRegistry` an optional `getPackage(id)`. Omitted, the judge keeps the suffix rule.

FROM → TO:

- `PUT /api/v1/meta/object_extension/crm_account?package=partner.custom` with `{ extend: 'crm_account', fieldGroups: [...] }`, where `crm_account` belongs to HotCRM (saved, never applied) → the same body under `?package=hotcrm.custom`, the object's pair.

One-line fix: move the key into the package the refusal names, or remove it and place what the package brings with `place`.
