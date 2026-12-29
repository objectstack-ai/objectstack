---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
---

feat(metadata-protocol,objectql,spec)!: the publish gate judges a row rule on the object as the write will leave it

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill says which definition the publish gate judges a row rule on; `content/docs/deployment/validating-metadata.mdx` does and is updated here

<!-- adr-0087: registered row-rule-judged-on-the-drafted-object -->

**BREAKING** accept-set narrowing of the metadata publish doors. No schema changes, and stored metadata is not rewritten.

The gate asks the engine's filter check whether it admits a permission set's row rule (`rowLevelSecurity[].using` for `select` and `all`), an object's `defaultRowScope` or a membership key's `filter`. The engine answered for the object the registry already held. For an object that is itself a draft there was none, and for one a draft changes it was the old definition. The gate now states the objects the write creates or changes, each with the fields it will be served with: the drafts of this write, and every published extension of an enabled package that this write does not redraft, in the registry's own order.

- **Refused now:** a rule the engine's filter check refuses, on an object the same write creates or changes, such as one that reads a formula field, or tests a number field as text. The draft answers `publishable: false` with `rls-predicate-unenforceable` (the MCP draft tools, and the draft read of `/meta`), and the package publish is refused with nothing landed. Before, the draft was called publishable, the package published, and every read by a holder of the set answered `INVALID_FILTER` (400). An object saved live with such a `defaultRowScope` of its own is refused `422 INVALID_METADATA`. A permission set's rule on a field that the package's own extension draft takes off the object is refused too, with `rls-predicate-unknown-field`.
- **Accepted now:** a rule on a stored field that a live object only gains in the same package publish. It was refused, although it runs once the package is published. An object saved live with a `defaultRowScope` on a stored field the same save adds is accepted for the same reason. So is a rollback of an object whose `defaultRowScope` reads a field the rollback brings back.
- **Accepted now:** a permission set's rule on a field that another package's published extension adds, when the same publish changes the object and the draft does not repeat that field. It was refused with `rls-predicate-unknown-field`. The other checks of a permission set that look a field up on the object read the same fields.
- **Not judged:** what only the database driver refuses. A plain comparison on a field that holds a list or `json` is still called publishable and can answer `INVALID_FILTER` on the first read, on a drafted object as on a live one.
- **Unchanged:** an object the write does not touch gets the verdict and the message it had. One permission set published alone, or saved live, is judged on the live object, as before. An object's own `defaultRowScope` and membership keys may still name only the fields its own package gives it. No read decides differently.
- `EngineFilterJudgementOptions` (`@objectstack/spec`) has a new optional member, `objects`: definitions `judgeFilter` judges with in place of the registry's of the same name. The engine adds the system columns a registration adds, lays no extension over them, and registers nothing.
- `SchemaRegistry` (`@objectstack/objectql`) has a new method, `resolveObjectWithLayers(name, layers)`: the object it would serve with the given layers in place of the ones it holds. It registers nothing.

| Before (published, then every read failed) | After |
|:--|:--|
| `using: 'record.is_big == true'`, where `is_big` is a formula `record.amount > 100` | `using: 'record.amount > 100'` |

FROM → TO: `record.FORMULA_FIELD == true` → the comparison on stored fields the formula stands for. Fix: write the comparison out, or store the value in a field of its own and filter on that. `os explain rls-predicate-unenforceable` prints the rule, and `os migrate meta` lists the entry `row-rule-judged-on-the-drafted-object`.
