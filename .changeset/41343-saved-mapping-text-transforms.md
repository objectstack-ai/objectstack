---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/rest': minor
---

feat(data): a saved import mapping may declare `trim`, `uppercase` and `lowercase`, as an inline mapping entry already could

Clause-②: yes (widening)
Metadata-protocol: added

A mapping a package ships (`defineMapping`, `fieldMapping[].transform`) accepted `none`, `constant`, `lookup`, `split`, `join`, `javascript` and `map`, while the import screen's inline mapping entry also accepted `trim`, `uppercase` and `lowercase`. A package therefore had no way to lower-case its key column: an import keyed on an email the object stores lower-cased failed or created a duplicate on every row typed in another letter case, and `transform: 'lowercase'` was refused at `fieldMapping[N].transform`.

`TransformType` now accepts the three text transforms, and the import path (and the connector sync that applies a mapping) runs them before the `upsertKey` match, with the implementation the inline entry uses (`IMPORT_TEXT_TRANSFORMS` and its key type `ImportTextTransform`, both exported by `@objectstack/core`). A blank cell, `nullValues` included, is left as it is, and a value that is not text passes through.

```ts
fieldMapping: [{ source: 'Email', target: 'email', transform: 'lowercase' }],
mode: 'upsert',
upsertKey: ['email'],
```

Nothing that parsed before parses differently.
