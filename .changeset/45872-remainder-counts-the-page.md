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
Metadata-protocol: semantic
Skills-docs: updated here — `content/docs/data-modeling/object-extensions.mdx` and the `group` describe text teach the value; no published skill does

`{ group: '*' }` draws every field of the object that nothing else draws. It read only the
sections of its own block, so on a page that shows its head in one `record:details` block and
the rest in another, the `'*'` section drew the head a second time. It now counts every
`record:details` block of the same page that shows the same record: the groups their sections
name and the fields they list.

- What another block names or would draw stays with that block, also when a `visibleWhen` hides the
  block or the group, when the reader may not read a field of it, and when the block's own
  `hideFields` drops a field of it.
- A block bound to another record through `dataSource` is not counted.
- Blocks in tabs, in other slots and in containers count alike, whether the tab has been opened or not.
- When several blocks hold `'*'`, the first one in page order draws the rest, also when it stands in a
  tab nobody has opened. Page order is the order in which the metadata lists the blocks, regions
  included. A block that a condition hides, or whose `requiredPermissions` the reader lacks, leaves the
  rest to the next one.
- The `visibleWhen` in front of an earlier such block, its own or a container's, is read where the later
  block stands, so write it with what both places have: `current_user`, `page`, and `record` on blocks of
  the page's record. One that needs what only its own place gives (`data` of a container with an API
  binding, a tab's own row fields, or the page's `record` before a block bound to another record) reads
  as not met there, and both blocks draw the rest. If the later block stands inside a `data` of its own,
  that one is read, and neither may draw it.
- Studio's page designer shows the same as the page.

A page with one `record:details` block is drawn as before. If a page names a group in one block
and relied on `'*'` in another block to repeat it, name the group in both.

Look at a page whose blocks are alternatives of each other, each shown on one kind of record. If one
of them names a group and the other relied on `'*'` to draw it, that group is now gone on the kind of
record the other one shows on, because a hidden block keeps what it names. Name the group in both
blocks there too.

`@object-ui/core` exports `withRestOfPage`, which the page renderers call before they lay a page
out. It writes nothing that is saved, and there is no new authorable key.
