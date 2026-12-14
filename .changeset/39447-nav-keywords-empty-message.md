---
'@object-ui/types': patch
---

fix(types): an empty navigation `keywords` list is refused with the spec's prescription

Clause-②: no
Metadata-protocol: none

The `@object-ui/types` mirror of a navigation entry refuses `keywords: []` with the same text the platform's save door gives: "a navigation entry's `keywords` list is never empty — give at least one word a person would type to find the entry, or leave the key out." It used zod's default "too small" text before, so `objectui validate` refused without saying what to write. The accept set does not change: what parsed still parses, and an empty list was refused before too.

In the Console (unpublished), saving a translated label in the design-mode menu no longer re-saves a hand-written empty `keywords` list on that entry, which the translation save door refuses.
