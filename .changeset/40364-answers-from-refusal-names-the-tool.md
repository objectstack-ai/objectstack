---
'@objectstack/spec': patch
---

fix(spec): the refusal of a skill with `answersFrom` and no `search_knowledge` binding no longer offers a wildcard

Clause-②: no
Metadata-protocol: none

A skill that declares `answersFrom` without binding `search_knowledge` is refused at parse. The refusal ended "Add "search_knowledge" to `tools` (or a wildcard that matches it), or remove `answersFrom`." An app (package) skill that followed the wildcard half parsed and was then refused by `os validate` (`ai-skill-tool-wildcard`). The sentence now reads: Add "search_knowledge" to `tools` by name, or remove `answersFrom`. Message and doc comment only; what parses is unchanged.
