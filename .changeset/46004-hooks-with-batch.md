---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/runtime": minor
"@objectstack/metadata-protocol": minor
"@objectstack/rest": minor
"@objectstack/cli": minor
"@objectstack/platform-objects": minor
---

A hook can take all the records of one insert in one run: `batch: true` (#46004).

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follows in a change of its own (the hook pages of `objectstack-data`)

A hook runs once for each record, so a hook that reads the price of its line asks the database once per line. With `batch: true` it runs once for the whole insert, and finds the records in `ctx.records`, each with its own `input`, `result`, `index`, `title()` and `notice()`. One record is a batch of one.

- **A hook without `batch` runs exactly as before.** Nothing asks an app to move one, and an object without a batch hook keeps the order of its hooks.
- **Every way to create several records gets it**: a document saved with its lines (`POST /batch`), an import, `createMany`, a flow, and `ctx.api.object('x').insert([...])`. A document's lines are stored together where all hooks of the app on them that can read other records have `batch: true`.
- **Inserts only.** `batch: true` is refused with another event, with `async: true`, a `retryPolicy`, `onError: 'log'` or an `expression` body. `ctx.input`, `ctx.result`, `ctx.previous`, `ctx.dispatch`, `ctx.title` and `ctx.notice` are not there, and reading one says where to look instead.
- **On an object with a batch hook, a rule of the parent that reads the total of its lines judges the last total** when a document is saved with them, not the total after each line.
- `BatchHookContext<object, event>` types the context, and `objectstack build` checks a handler against it.
- **For a plugin author:** `insert` takes `onBatchHookRefusal`, called when a batch hook refuses the records it was handed.

How to write one, and how to move an existing hook: [Record hooks](https://docs.objectstack.ai/docs/automation/hooks).
