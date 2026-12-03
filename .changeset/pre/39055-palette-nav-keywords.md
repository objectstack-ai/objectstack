---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the command palette finds a navigation entry by its old name or another alias, and shows each navigation result under its group path

Clause-②: yes (widening)
Metadata-protocol: none

A navigation entry's `keywords` now have their reader.

- **The served app carries each entry's aliases for the reader's locale.** `translateApp` gives every navigation node its own source-language `keywords` plus the reader's locale's `apps.<app>.navigation.<id>.keywords` from the translation bundle (the first locale along the chain that lists any), each word once. A locale's words add to the source words; they never replace them. So an English alias still finds the entry in a Chinese session, and a Chinese-only alias finds it there and not in English. A node whose bundle lists no keywords is served as before.
- **The ⌘K palette matches navigation entries on their `keywords`** as well as on their label and machine name, under the same word-prefix and substring rule. When only an alias found the entry, the row shows it after the entry's name: 「原名 岗位持有人」 in Chinese, "Formerly Position Holders" in English (a new `console.commandPalette.formerName` string in every console locale). A group's label and `keywords` find the visible entries under it, so a renamed group is still found by its old name, and each of its entries shows the group's matched alias. An entry found through an alias counts as found, so the palette does not offer to create a record from those words. `action` and `doc` entries accept `keywords`, but nothing reads them yet.
- **Every navigation result shows its group path** before its name, 「人员与组织 › 业务单元」, nested groups outermost first; an entry at the top level of the menu shows its name alone.

The key's liveness row (`navigation.children.keywords`) is now `live`, and its describe no longer carries the `[PLANNED — not yet read]` marker.

No action needed for existing metadata.
