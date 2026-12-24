---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

fix(spec): a namespace derived from a long package id ends on a whole word

Clause-②: no
Metadata-protocol: none

- **`deriveNamespaceFromPackageId`.** A package that declares no namespace takes one from the last segment of its id. A segment over 20 characters was cut at the 20th character, often inside a word, and every object of the app then carried that prefix. The cut now goes back to the end of the last whole word: `com.example.qa1224-ceshi-yingyong` gives `qa1224_ceshi`, not `qa1224_ceshi_yingyon`. A segment of 20 characters or fewer is unchanged, and one long word is still cut at 20 characters.
- **Installed packages keep their namespace.** Installing over an installed package with a manifest that declares no namespace used to derive it again. It now keeps the namespace the installed package holds. A declared namespace still wins.
- Two long ids whose whole words are the same now derive the same namespace, and the second install is refused with `NAMESPACE_CONFLICT`. Declare `manifest.namespace` on one of them.
