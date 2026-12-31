---
"@objectstack/cli": patch
"@objectstack/spec": patch
---

feat(cli): `os push` and `os pull` sync the scripts of a flow's steps

Clause-②: yes (widening)
Metadata-protocol: none

A flow with a `script` step could not be in a syncable package. Now it can, when the step carries its script:

- as text in `config.body`, or as a function of the package's `logic/` that the step names in `config.handler`, with `capabilities` beside it. `os push` bundles the function and checks its types, as it does for a hook and an action. The type of its argument is the new `FlowScriptContext` of `@objectstack/spec/automation`.
- A script changed in Studio comes back line by line, with git conflict marks where both sides changed the same line.
- The plan of a push names each step whose script is new or changed and what it may use. On a server with `OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1` it says that the scripts are stored and will not run.
- `os locate` finds the line of a failed step in `logic/`.

A step that names a `function` of the server's own code still cannot be synced, and the message says how to write it instead.
