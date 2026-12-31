---
"@objectstack/spec": minor
"@objectstack/metadata-core": patch
"@objectstack/metadata-protocol": patch
"@objectstack/service-automation": minor
"@objectstack/runtime": minor
"@objectstack/rest": patch
"@objectstack/lint": minor
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(automation): a `script` step of a flow can carry its script, which runs in the sandbox

Clause-②: yes (widening)
Metadata-protocol: added

A `script` step could only call a function that the app's code registers, so a flow made in Studio could not compute anything beyond a formula. It now takes the script itself in `config.body`, in the shape of a hook's or an action's body:

```ts
config: {
  body: { language: 'js', source: 'return ctx.input.days * 2;' },
  inputs: { days: { dialect: 'cel', source: 'record.days' } },
  outputVariable: 'doubled',
}
```

- The script reads `ctx.input` and returns a value. It computes only: `body.capabilities` may name `log` and `crypto.uuid`, and the records are read and written by the other steps of the flow.
- A step has a `body` or a `function`. A step with neither, or with both, is refused when the flow is saved, as before for one without a `function`.
- A script that throws fails the step with its own sentence, so a `fault` edge or a `try_catch` catches it.
- `os validate` and the save refuse a script that does not compile (`flow-script-body-does-not-compile`) or that calls something it may not (`flow-script-capability-undeclared`).
- `OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1` stops the scripts of flows written in the environment. The scripts that an app's own code ships keep running. A server that already sets `OS_DISABLE_AUTHORED_HOOKS` and `OS_DISABLE_AUTHORED_ACTIONS` has to set this one too: neither covers a flow.
- The text of a script is served to people who may author metadata, as that of a hook, an action and a job is. Everyone else is served the flow without it.
- In Studio, the step's panel has a Script box and the two capabilities.
