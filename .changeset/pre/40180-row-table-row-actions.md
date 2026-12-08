---
'@object-ui/app-shell': minor
'@object-ui/types': minor
'@objectstack/spec': minor
---

feat(app-shell): a `row-table` row can carry declared actions in a trailing "⋮" menu, offered per row by a condition on that row

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches the console's product-page blocks (`row-table`, `tile-grid` and the rest); the new keys are taught in the app-shell README and the pages and data-source docs

Who sees it: anyone on a page that lists rows from an API answer with the generic `row-table` block (the cloud console's apps tab is the first), once the page declares `rowActions`.

- **Before:** `row-table` drew header and cells only, so a page whose rows come from an API answer (not from an object) had nowhere to put an action on a row.
- **After:** a `row-table` may declare `rowActions: [{ name, label, visible?, type, target, values?, confirmText? }]` and `rowActionsFallback`. Each row draws a trailing "⋮" menu, the list view row menu's trigger and dropdown, holding the actions whose `visible` CEL predicate (over the row as `record`) admits that row; a row that admits none draws the fallback text, or nothing. An action is the page button's `url` or `api` action run through the page's action runner: `target` may carry `${ctx.record.FIELD}` tokens from the row, an `api` action sends `values` (`{ key: dotted row path }`) as its body after its `confirmText`, the page's bound lists read again on success, and a refusal shows the server's sentence. A key an action does not read, or a value it cannot use, draws the block's error panel naming the key; the `@object-ui/types` arm refuses the same at validate time.
- **`@object-ui/types` judges an action's `target` by its `type`:** a `url` target by `@objectstack/spec`'s `navigationTargetRefusal`, the grammar a page button's url target is judged by (`javascript:`, `data:`, `//host` and a bare relative target are refused), and an `api` target must start with `/` or `http(s)://`. A blank `label`, `confirmText`, `visible`, `target` or `rowActionsFallback`, and a `values` key opening with `_` or named `recordId` (the runner's own), are refused; the block's reader refuses the same.
- **`@objectstack/spec` publishes `navigationTargetRefusal`** from its `ui` entry, so a door outside the package judges a navigation target by the one grammar instead of restating it.
- **No change** for a `row-table` that declares no `rowActions`: it draws no actions column.
