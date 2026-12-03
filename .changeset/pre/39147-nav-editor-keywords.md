---
'@object-ui/app-shell': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
---

feat(console): Setup's and the Studio's navigation editor edit an entry's search keywords

Clause-②: yes (widening)
Metadata-protocol: none

A navigation entry's `keywords` (the other words a person may type in the console's search to find it, such as its old name after a rename) can now be set in the navigation editor that Setup's app editor and the Studio's nav inspector share, instead of only in source.

- The new **Search keywords** field adds, edits and removes words on every entry type except a separator. Removing the last word removes the key; nothing writes an empty list.
- Each edit is checked against the spec's own `keywords` rule before it is written: a keyword over the length limit, or one keyword too many, is not written, and the spec's message is shown beside the field.
- `NavigationEntryItem` (`@object-ui/types`) declares the optional `keywords` member, typed from the spec's nav-item base, so the editor and the served entry shape agree.
- New strings `engine.inspector.appNav.keywords`, `keywordsHint`, `keywordsAdd`, `keywordsItem`, `keywordsRemove` and `keywordsEmpty` in the Studio namespace (`en`, `zh`).
