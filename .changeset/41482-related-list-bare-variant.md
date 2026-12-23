---
'@objectstack/spec': minor
'@object-ui/types': minor
'@object-ui/plugin-detail': minor
'@object-ui/console': patch
'@objectstack/console': patch
---

feat(spec,plugin-detail): a related list inside a page card can drop its own card with `variant: 'bare'`

Clause-②: yes (widening)
Metadata-protocol: added

`record:related_list` takes `variant: 'card' | 'bare'`, the words `object-metric` already uses for the same choice. `card` is what the list has always drawn, and it stays the default. `bare` drops the list's own outline, fill and side inset, so a list placed inside a `page:card` no longer reads as a box in a box: its title and its table line up with the card's other content. It holds in every state of the list (rows, empty, load failed) and at phone width.

```ts
{
  type: 'page:card',
  properties: {
    title: 'Members',
    children: [{
      type: 'record:related_list',
      properties: { objectName: 'sys_member', relationshipField: 'organization_id', variant: 'bare' },
    }],
  },
}
```

A panel in the record page's related column and the enlarged tab keep their own look and do not read the key. Nothing changes for a page that does not set it.
