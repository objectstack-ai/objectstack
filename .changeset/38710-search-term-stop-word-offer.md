---
'@objectstack/service-knowledge': patch
'@objectstack/platform-objects': patch
---

feat(knowledge): Preview Terms offers the terms most passages hold as stop words, and Add as Stop Word adds one

Clause-②: no
Metadata-protocol: none

Who sees it: a platform administrator in Setup → Search Terms, trying a question against one knowledge source.

- **Offered stop words.** When Preview Terms counts a named source's passages, a term held by more than half of them (strictly: exactly half is not) is listed under Offered as Stop Words. Nothing is offered, and the note says why, when the passages are not counted, no source is named, no segmenter cuts questions, or the source is searched by vectors alone. There is no setting for the bar, and no list of a whole source's terms: the hint covers only the questions the administrator tries. `KnowledgeTermPreview` gains `stopWordCandidates`.
- **Add as Stop Word.** A new list action, for an administrator with Manage Platform Settings, takes the question, the source and one offered term, and writes one enabled stop word scoped to that source, under the administrator's own permissions. It previews the question again and adds the term only when that preview offers it; a term the source already has an entry for (the same term key, either kind, enabled or not) is answered as existing and nothing is written; any other caller is refused with `403 PERMISSION_DENIED`. The answer shows the question cut again. The action is labelled in every platform locale (加为停用词 in Simplified Chinese).
