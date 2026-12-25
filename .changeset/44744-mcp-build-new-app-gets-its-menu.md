---
'@objectstack/skills': patch
---

docs(skills): objectstack-mcp-build plans the `app` item a new app needs, so what it builds is in the menu

Clause-②: no
Metadata-protocol: none

An assistant that builds an app through the MCP draft door saved the objects, views and dashboards and stopped there. After the person published them, nothing new was in the menu, because a person reaches objects, boards and dashboards only through an `app` item's `navigation`, and the skill's order of work never named that item.

- **Where the items are planned (section 2).** A new app's package has no `app` item, so one is saved right after its objects, with a `navigation` entry for each, and saved again when a board, page or dashboard joins. A package that already holds an `app` item gets no second one: the entries are added to that item, or the assistant asks. An item added to an existing app gets its entry in that app's navigation, or the report says that it did not. A field or flow change leaves navigation alone.
- **The order of saves (section 4).** A new `app` follows its objects, before any flow. It is no longer kept for the end: an assistant that stops part way through a larger app had saved no `app` yet, and what the person then published was in no menu.
- **The hand-over (section 5).** The report names the `app` item that opens what was saved, or says that none does, also when only a part was built.
- **After a publish.** An empty `list_drafts` after the person published means the drafts were published, not lost.

The file is the size it was: each new word is paid for by wording that left the same file, and no rule is removed. Nothing an author can write changes.
