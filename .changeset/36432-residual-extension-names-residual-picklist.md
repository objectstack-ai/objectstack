---
'@objectstack/metadata': minor
'@objectstack/cli': patch
---

fix(metadata): a residual picklist named only by a residual `objectExtensions` entry is no longer refused as unreferenced

Clause-②: yes (widening)
Metadata-protocol: added

In a composed stack (one with `packages[]`), a top-level picklist no package body declares is refused as `picklist-residual-unreferenced` (by `os validate` / `os build`) and as `INVALID_METADATA` (at boot) when no field the engine registers names it. The judgement now counts the fields of the stack's own top-level `objectExtensions` entries that no package body carries: the engine registers those under the stack's id, and one whose field names such a list is already skipped at boot with a warning naming the list, so the list is not silently dropped. The refusal's wording no longer says a top-level `objectExtensions` entry is unregistered; a top-level copy of an object a package body declares and a top-level `plugins[]` entry are still not registered, and a list only they name is still refused.
