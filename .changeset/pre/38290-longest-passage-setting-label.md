---
'@objectstack/service-settings': patch
---

fix(service-settings): the Knowledge page names `chunk_target` for what it is, the longest passage

Clause-②: no
Metadata-protocol: none

The Knowledge settings page labelled `knowledge.chunk_target` **Target chunk size**, while its help text, and the splitter that reads it, treat it as a maximum: no passage is longer, and many are shorter (under the `markdown` split, a section that fits is one passage of whatever length it has). The label now reads **Longest passage (characters)**, and the help text adds that passages can be shorter, in every locale the page ships (en, zh-CN, zh-Hant, ja-JP, ko, de, es-ES, fr, pt-BR, ru, ar). Earlier notes that name **Target chunk size** (the splitter, the knowledge skill) mean this same setting under its old label. The key, its default (800), its bounds and what reads it are unchanged.

What to do: nothing. A script or seed that writes `knowledge.chunk_target` keeps working.
