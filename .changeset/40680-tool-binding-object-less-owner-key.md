---
"@objectstack/lint": patch
---

Clause-②: yes
Metadata-protocol: none

`ai-tool-binding-target-unknown` no longer refuses a tool record bound to a top-level action that the tool-record door runs. Lint (`os validate`, `os lint`, `os build`) and the publish verdict now match owner keys the way the door does:

- A `binding` with no `objectName` names an action declared with no `objectName`, with `objectName: 'global'`, or with the legacy `objectName: '*'`. Before, only the first resolved, and the other two were refused as "the record's package does not declare" the action.
- A `binding` with `objectName: 'global'` names a top-level action that declares no `objectName`, because the runtime registers such an action under `'global'`.

A name that no action has is still refused, as is an owner key the door does not match exactly (`binding.objectName: 'global'` does not name an action declared under `'*'`). An object-bound action still needs its `objectName` in the binding.
