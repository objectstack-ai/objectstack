---
'@objectstack/skills': patch
---

docs(skills): objectstack-i18n says `fallbackLocale` serves a missing translation only in a package that declares `i18n`

Clause-②: no
Metadata-protocol: none

"First checks" rule 2 of `objectstack-i18n` said `fallbackLocale` serves a missing translation, with no condition. The runtime serves the fallback only for text whose package declares an `i18n` block; text of a package with no block reads in the reader's own language where a translation exists, else as its author wrote it. The rule now says both halves, so an agent that adds one English translation to a Chinese-authored app with no block also declares `i18n` when other readers should get the English text.

The skill's eval set gains that case. The file stays at its token ceiling: the new words are paid for by trims in the same file, and nothing an author can write changes.
