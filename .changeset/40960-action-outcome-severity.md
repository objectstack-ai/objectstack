---
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
'@objectstack/plugin-webhooks': minor
'@object-ui/types': minor
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
---

feat(spec,ui): an action declares the toast tone of each outcome (`outcomeSeverity`), so bad news is no longer a green success toast

Clause-②: yes
Metadata-protocol: added

An `api` or `script` action that declares `outcomeMessages` may now declare `outcomeSeverity` beside it: a map from the same outcome name to one of `info`, `success`, `warning`, `error`. The toast that shows the outcome's sentence takes that tone; an outcome left out, and every action that declares no map, is shown as a success toast exactly as before.

```ts
outcomeMessages: {
  delivered: 'Test delivered: the receiving system answered {{ result.responseCode }}.',
  not_delivered: 'Test not delivered. Reason: {{ result.error }}',
  sending: 'Test sent, but the receiving system has not answered yet.',
},
outcomeSeverity: { not_delivered: 'error', sending: 'info' },
```

The tone changes the toast's style only. An outcome means the work was done and says how it went, so refresh, `onSuccess`, chains, Undo and the returned result run as for any success; when the work was not done, the handler answers a refusal, which shows the failure toast and stops a chain. The console reads only the outcome name the handler answered, never another field of the answer.

Publishing refuses a value outside the four, an entry that names no `outcomeMessages` entry, and the key wherever `outcomeMessages` is refused: on a `url`, `modal`, `flow` or `form` action, beside `resultDialog`, and beside `operation: 'update'`. `outcomeTone` is answered with the rename to `outcomeSeverity`.

- `@objectstack/spec`: `ActionSchema.outcomeSeverity`; the `outcomeMessages` describe now calls the map result copy. The Studio action form offers the key as JSON next to `outcomeMessages`.
- `@object-ui/core`: the runner's success toast takes the declared tone (`declaredOutcomeSeverity`); `ActionDef` declares the key, derived from the spec.
- `@object-ui/components`: `action:button`, `action:icon`, `action:group` and `action:menu` forward the key to the runner. `@object-ui/types`: `UIActionSchema` declares it.
- `@object-ui/app-shell`: the console's error and info toasts keep the description and Undo a success toast carries, so a toned outcome loses neither; switching an action's type in Studio clears the key with `outcomeMessages`.
- First users: the webhook "Send Test" shows "Test not delivered" as an error toast and "still sending" as an info toast; the five invite actions show an invitation created on a server with no mail (`link_only`) as a warning toast.

Nothing to migrate.
