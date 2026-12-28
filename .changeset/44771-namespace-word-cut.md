---
'@objectstack/spec': minor
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
---

fix(spec): a namespace derived from a long package id ends on a whole word

Clause-②: yes
Metadata-protocol: semantic

- **The default of `manifest.namespace` changes for a long id.** A package that declares no namespace takes one from the last segment of its id (`deriveNamespaceFromPackageId`). A segment over 20 characters was cut at the 20th character, often inside a word, and every object of the app then carried that prefix. The cut now goes back to the end of the last whole word: `com.example.qa1224-ceshi-yingyong` gives `qa1224_ceshi`, not `qa1224_ceshi_yingyon`. A segment of 20 characters or fewer is unchanged.
- **The cut at 20 characters stays when the whole words cannot be a package's namespace:** one long word, a first word of one letter, a platform-reserved namespace, or a literal of the address grammar. `com.acme.system-administration` still gives `system_administratio`, not `system`, and still installs.
- **Installed packages keep their namespace.** Installing over an installed package with a manifest that declares no namespace used to derive it again. It now keeps the namespace the installed package holds. A declared namespace still wins.
- **More long ids meet.** Two long ids that share the leading words that fit in 20 characters now derive the same namespace, and the second install is refused with `422 NAMESPACE_CONFLICT`. Declare `manifest.namespace` on one of them.
- **Duplicating a package under the suggested id, `ID-copy`, is refused in more cases.** When the package's namespace has 16 to 19 characters, `copy` no longer fits, so the copy derives the package's own namespace and is refused with `422 NAMESPACE_CONFLICT`, as one of 20 characters always was. Give the copy a shorter id, or send `targetNamespace`.
- **`@objectstack/spec/kernel` exports `PLATFORM_RESERVED_NAMESPACES`** (`base`, `system`, `sys`), moved from `@objectstack/metadata-core`, which still exports it.
