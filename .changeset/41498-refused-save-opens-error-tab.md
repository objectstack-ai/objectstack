---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a refused Save on the record page opens the tab that holds its error

Clause-②: no
Metadata-protocol: none

On a record page whose object declares field tabs, the Edit state keeps a field tab mounted while it edits a child table there, so a refused Save could place a line's reason on an editor in a hidden tab. The reader saw only the banner and could not tell which tab held the line.

- When Save is refused and nothing on screen shows a reason, the page now opens the first tab that holds one: **Details** (while it is a tab), then the field tabs in order. A tab holds a reason when a field the refusal names sits in one of its groups, or when a table it draws lists a line or table reason. When the tab on screen already shows one, the page stays where it is.
- While editing, a table opened by its ⤢ is shown where it is edited (its field tab, or **Details**), and the tab row now marks that tab as active instead of the ⤢ tab.
- No change to what is saved or how: the reasons are placed where they were before.
