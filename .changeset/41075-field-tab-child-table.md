---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
'@object-ui/plugin-detail': minor
---

feat(spec,plugin-detail): a field tab that names a child-placing field group draws the child's table, so the record page keeps its details | tabs layout

Clause-②: yes (widening)
Metadata-protocol: added

A parent object can place a child's grid on its New / Edit form with a field group (`fieldGroups[].relatedList`). On the standard record page the same group drew the child as a table among the parent's fields, and a table in the details meant the wide full page stopped pinning the details beside the tabs: the page fell back to one column. An app had to choose between entering child rows with the parent and the two-column record page.

Now a record-page field tab (`ObjectSchema.fieldTabs`) may name that group. The parse no longer refuses it (it refused "a group with relatedList" before); a group no `fieldGroups` entry declares, a group two tabs name and a repeated `key` are still refused:

```ts
fieldGroups: [
  { key: 'basic', label: 'Basic' },
  { key: 'demand', label: 'Product demand', relatedList: 'account_demand' },
],
fieldTabs: [{ key: 'demand', groups: ['demand'] }],
```

- The parent's forms still inline the child at the group, as before.
- The record page draws the child's table in that field tab, at the group's position among the tab's groups, and no longer in the overview.
- The child keeps one tab: its own related-list tab merges into the field tab, which carries the child's count when it holds that one table. A `relatedLists` entry naming the child supplies the table's title and columns and never adds a second tab; field tabs stay ahead of the related-list tabs.
- The tab is titled by the placing group's label (the table's title when the group has none).
- Whether the wide full page pins its details is judged on the overview after the move, so a page whose tables all sit in field tabs pins again.
- The table is still one of the record's body tables: the record's Edit state edits it in place, and its ⤢ opens it as a tab of its own.

Nothing changes for an object whose `fieldTabs` names no placing group. Studio's object form help for Field Tabs says so too (`@objectstack/platform-objects` metadata-form translations). The CRM example's opportunity now draws its product lines in a Products tab.
