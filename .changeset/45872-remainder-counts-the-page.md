---
'@objectstack/spec': minor
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@objectstack/lint': patch
'@object-ui/types': patch
---

feat(spec,plugin-detail): a `record:details` section `{ group: '*' }` counts what the page's other details blocks draw

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches `{ group: '*' }`; `content/docs/data-modeling/object-extensions.mdx` and the `group` describe text do, and both are updated here

`{ group: '*' }` draws every field of the object that nothing else draws. It read only the
sections of its own block, so on a page that shows its head in one `record:details` block and
the rest in another, the `'*'` section drew the head a second time. It now counts every
`record:details` block of the same page that shows the same record: the groups their sections
name and the fields they list.

- A group another block names stays with that block, also when its `visibleWhen` hides it or the
  reader may not read a field of it.
- A block bound to another record through `dataSource` is not counted.
- Blocks in tabs, in other slots and in containers count alike, whether the tab has been opened or not.
- When several blocks hold `'*'`, the first one shown on the page draws the rest and the others draw none of it.
- Studio's page designer shows the same as the page.

A page with one `record:details` block is drawn as before. If a page names a group in one block
and relied on `'*'` in another block to repeat it, name the group in both.

`@object-ui/core` exports `withRestOfPage`, which the page renderers call before they lay a page
out. It writes nothing that is saved, and there is no new authorable key.
