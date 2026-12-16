---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail)!: a markdown, rich-text or HTML field draws in its group on the record page; it gets a tab of its own only where the object declares one

Clause-②: no (narrowing) — removes four published `@object-ui/plugin-detail` exports (`buildLongTextTabItems`, `longTextTabFields`, `RecordPageLongTextTab`, `DefaultPageColumns.longTextTabs`); no metadata key is added or narrowed, `fieldTabs` exists since #37802
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-detail#buildLongTextTabItems, @object-ui/plugin-detail#longTextTabFields, @object-ui/plugin-detail#RecordPageLongTextTab, @object-ui/plugin-detail#DefaultPageColumns.longTextTabs) Published renderer helpers and a host-facing partition member of plugin-detail with no metadata surface: no Zod schema, no spec declaration, no stored row, so there is nothing for objectstack migrate meta to rewrite; the compiler carries the break. -->

Who sees it: anyone opening a record whose object has a `markdown`, `richtext` or `html` field on the standard (synthesized) record page.

- **The field draws in its group.** Such a field is no longer taken out of the overview and given a tab of its own because of its type. It is drawn in its field group, like any other field, as it was before 19.0.0. On a wide page it is in the left column; on a narrow page or a phone 「Details」 is first and open again.
- **A tab only where the object declares it.** To keep a long-text field in a tab of its own, give the field its own entry in `fieldGroups` and name that group in `fieldTabs`. The tab is drawn right after the overview, titled with the group's label:

  ```ts
  fieldGroups: [
    { key: 'basic', label: 'Article', fields: ['title', 'category', 'status'] },
    { key: 'content', label: 'Body', fields: ['body'] },
  ],
  fieldTabs: [{ key: 'content', groups: ['content'] }],
  ```

  No new metadata key: `fieldTabs` is the object's existing declaration. The starter app's help article (`biz_article`) now declares its body this way, so its page keeps the body tab.

**BREAKING** for code that imported the long-text tab helpers of `@object-ui/plugin-detail`. They are removed with the derived tabs. No metadata changes.

- FROM `buildLongTextTabItems(def)` / `longTextTabFields(def)` TO nothing: delete the call. The synthesized page emits no long-text tab, so there is nothing to build; declare a field tab with `fieldTabs` instead.
- FROM the `RecordPageLongTextTab` type and `DefaultPageColumns.longTextTabs` TO nothing: delete the reference. A declared tab arrives in `DefaultPageColumns.fieldTabs`, as every field tab does.
- `buildDefaultPageColumns` now answers `null` for a page that carries a `field:FIELD` tab, so such a page (for example a Studio seed taken from a 19.0.0 synthesized page) is drawn as written, not in columns. To lay it out again, remove the `field:FIELD` tab from the stored page, and declare the field's group in `fieldTabs` if it should keep a tab.
