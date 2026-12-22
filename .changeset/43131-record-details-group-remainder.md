---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/plugin-detail': minor
'@object-ui/types': patch
---

feat(spec,plugin-detail): a `record:details` section accepts `{ group: '*' }`, which draws the fields no other section of the block draws

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `skills/objectstack-ui` (rules/pages.md, rules/navigation.md) teaches `record:details` without a section list or as the last resort, and nothing it says changes; `content/docs/data-modeling/object-extensions.mdx` teaches the key

An authored record page lists its fields, so a field another package adds to the object was never on it. A page can now ask for the rest:

```ts
{ type: 'record:details', properties: { sections: [
  { name: 'identity', label: 'Identity', fields: ['name', 'email'] },
  { group: '*' },
] } }
```

`'*'` draws, at its place, every declared field group no other section names, each under its own heading, then the ungrouped fields. A field another section lists by name is not drawn again, and `hideFields`, field permissions and a group's `visibleWhen` apply as to any section. A section of the rest whose fields are all empty is named in the line that closes the body, as with `hideEmpty: false`.

It follows `'*'` in `relatedLists`: any position, at most once, and with no other key beside it. A second one, or a key beside it, is refused at that key with what to write instead. A form section does not take it. `page-section-group-unknown` accepts it. `@objectstack/spec/ui` exports `SECTION_GROUPS_REMAINDER` and `isSectionGroupsRemainder`.

A block that holds `'*'` and has no field left to draw for the reader takes no space on the page, unless `showHeader` is on or the record has an approval status to show. A page without `'*'` is drawn as before.
