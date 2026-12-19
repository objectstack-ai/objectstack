---
'@objectstack/runtime': patch
---

fix(runtime): the tool-record door runs an environment-authored package's script action, and refuses a record rebound since the caller read it

Clause-②: yes (widening)
Metadata-protocol: none

`dispatchToolRecord` answered `404 RESOURCE_NOT_FOUND "Action … not found"` for a tool record bound to a script action of a package authored in the environment (installed through the protocol, its actions saved and published as stored rows), while `dispatchAction` ran the same action. The door dispatched the action's handler under the action's package, and the body of an authored action is bound in the environment's handler slot, not under its package. The door now hands the sole declaration of the action's name on its key to the action door's own handler attribution, as `dispatchAction` does. It still names the package when another holder declares the same name on the same key. A gated action is asked for confirmation as before, and runs once the person confirmed.

`ToolRecordCallRequest` takes an optional `expectedBinding`: the binding the caller read and showed the person who approved the call, in the record's own shape (`{ type, objectName?, name, input }`). When it is given and the record's binding differs, the door refuses with `409 RESOURCE_CONFLICT` and `details.reason: 'binding_changed'`, and runs nothing. The two bindings are compared structurally: the same `type`, `name` and `objectName`, and the same `input` keys in any order with equal values (constants by `===`, `{ param }` and `{ context }` sources by their value). A value the record reader cannot read as a binding is refused `400 VALIDATION_FAILED` on `expectedBinding`. Without the field, nothing changes.
