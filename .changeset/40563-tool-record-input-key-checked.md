---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a tool record's `binding.input` key must name an input its target takes

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered tool-record-binding-input-key-checked -->

**BREAKING** accept-set narrowing of the tool-record binding rule (`validateAiToolRecords`), at both of its doors: `os validate`, `os lint` and `os build`, and the publish of a tool record saved in an environment. `ToolSchema` is unchanged; a record already published keeps being read and only its next publish is judged. No switch restores the old behaviour.

- **Refused at error (`ai-tool-binding-input-unknown`, 422 `INVALID_METADATA` at publish).** A `binding.input` key that names no param the bound action declares (a param's `name`, else its `field`) and no dispatcher built-in (`recordId`, `objectName`, `_selectedIds`): the action door's param contract refuses every call carrying it. A `binding.input` key on a flow binding that names no variable the flow declares `isInput: true`: the engine binds a start value only to such a variable, so the value was dropped. A flow that declares no input takes no key. One finding per key, with the closest declared name when one is near.
- **Kept as the door keeps it.** An action that declares no `params` and has a handler reads its own bag (ADR-0104 D2's pass-through): only a key one underscore away from a built-in (`selectedIds`) is refused there. A declarative `operation: 'update'` takes exactly its declared params. An `api` action that folds the approver's `outputs.KEY` decision outputs admits that family.

Fix: rename the key to a param of the action or an input of the flow, declare it on the target, or remove it; `os explain ai-tool-binding-input-unknown` prints the rule, and `os migrate meta --from 18` lists the entry `tool-record-binding-input-key-checked`.
