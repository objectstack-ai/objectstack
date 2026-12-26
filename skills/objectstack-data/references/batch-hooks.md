# Hooks with `batch: true` — Reference

One insert can create many records: a document saved with its lines, an import,
`createMany`, a list handed to `ctx.api.object('x').insert([...])`. A hook runs once
for each, so ten lines ask the database for ten prices. With `batch: true` it runs
**once**, with all of them in `ctx.records`.

Use it on the line object of a document (quote, order, invoice, expense) for a hook
that reads or writes other records. **One such hook left without `batch` keeps every
line stored one by one**, so move all of that object's, or gain little. A hook
without `batch` keeps working as it is.

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

export default defineHook({
  name: 'quote_line_price',
  object: 'quote_line',
  events: ['beforeInsert'],
  batch: true,
  body: {
    language: 'js',
    capabilities: ['api.read'],
    source: `
      // One read for all lines, before the loop.
      const ids = [...new Set(ctx.records.map((r) => r.input.product))];
      const products = await ctx.api.object('product').find({ where: { id: { $in: ids } } });
      for (const record of ctx.records) {
        const product = products.find((p) => p.id === record.input.product);
        if (record.input.unit_price == null && product) record.input.unit_price = product.list_price;
      }
    `,
  },
});
```

| On each `record` | |
|:-|:-|
| `input` | Its fields. Set them one by one in `beforeInsert`; read-only in `afterInsert` |
| `result` | The stored record, read-only; `afterInsert` only |
| `index` | Its place in the insert, from 0 |
| `title(field?)`, `notice(message)` | As `ctx.title` and `ctx.notice` of another hook |

`ctx.input`, `ctx.result`, `ctx.previous`, `ctx.dispatch`, `ctx.title` and
`ctx.notice` do not exist here: code that names one is refused at save.

- **`beforeInsert` / `afterInsert` only**, and not with `async: true`, `retryPolicy`,
  `onError: 'log'` or an `expression` body. A hook that also runs on update: keep the
  update in a second hook, and let both call one function in `logic/`.
- **One record is a batch of one**: the same code serves a form.
- **The records may belong to different parents** (an import): group by the parent.
- `condition` is judged per record; those it rejects are not in `ctx.records`.
- **In `beforeInsert` no record of the batch is stored.** A line number or a
  duplicate check compares with the stored records **and** with `ctx.records`; or
  check in `afterInsert`, where one read finds both. A `unique` index refuses a
  duplicate without a hook.
- **A throw refuses the whole insert**, and a document saved with its lines is not
  stored at all. The hook may run a second time, record by record, to name the line;
  what the first run wrote is rolled back.
- **With one on the line object, a validation rule of the PARENT that reads a total
  of its lines judges the last total only**, not the total after each line.

Move a hook: read once before the loop, `ctx.input` becomes `record.input`, a
`return` that skipped the record becomes `continue`. Test it with one record and
with several.
