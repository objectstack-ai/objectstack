---
"@object-ui/components": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(components): in the advanced filter, a record picker with several records chosen says how many in the reader's language.

Clause-②: no
Metadata-protocol: none

A condition on a record field with "In" or "Not in" showed "2 selected" in English in every language, and the button that clears the choice carried the same text for a screen reader. Both now use the words the list already uses to count selected records, with the plural forms of each language.
