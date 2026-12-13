# Knowledge sources: order, expand, own passages

Three optional parts of an object source's `source`. Each field they name is
listed in `metadataFields`; shapes and bounds are in `ai/knowledge-source.zod.ts`.

<!-- os:check -->
```typescript
import { KnowledgeSourceSchema, type KnowledgeSource } from '@objectstack/spec/ai';

export const policyKb: KnowledgeSource = KnowledgeSourceSchema.parse({
  name: 'policy_kb',
  label: 'Policies',
  source: {
    kind: 'object',
    object: 'policy',
    content: ['title', 'body'],
    metadataFields: ['business_unit', 'product'],
    split: { strategy: 'markdown' },
    affinity: [{ field: 'business_unit', caller: 'business_unit', mode: 'nearest' }],
    expand: { window: 1, follow: ['product'] },
  },
});
```

- **`affinity` orders, never narrows**: `nearest` (one per source) puts the
  asker's own business unit first, then each parent, then every other hit;
  `boost` lifts a match by `places`. An asker matching nothing gets
  the store's order, and no hit is dropped: narrowing is `where` or sharing.
  The asker comes from the search's identity, never a tool argument. The save
  refuses a `field` that does not point at what its `caller` names (`user`:
  `sys_user`; `business_unit`: `sys_business_unit`).
- **`expand.window`** brings the passages on each side of a hit, in the same
  document, as its `neighbours`; refused on a `whole` split.
- **`expand.follow`** follows only the lookups it lists, one hop: a hit brings
  each related record's object, id and display title in `related`, not its
  fields, read as the asker; one they may not read brings nothing.
- Both ride beside the hits, outside `topK`, and adding them rebuilds nothing
  (a field newly listed in `metadataFields` does).
- **An app cutting its own passages** indexes those child records with
  `strategy: 'whole'` and `documentBy` (the parent link): `granularity:
  'record'` without `groupBy` then answers one hit per parent.
