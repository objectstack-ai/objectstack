---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a tool record bound to an action with no object may not pass `recordId` or `_selectedIds`

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered tool-record-object-less-action-record-key-refused -->

**BREAKING** accept-set narrowing of the tool-record binding rule (`validateAiToolRecords`, `ai-tool-binding-input-unknown`), at both of its doors: `os validate`, `os lint` and `os build`, and the publish of a tool record saved in an environment. `ToolSchema` is unchanged; a record already published keeps being read and only its next publish is judged. No switch restores the old behaviour.

- **Refused at error (422 `INVALID_METADATA` at publish).** A `binding.input` key `recordId` or `_selectedIds` on a binding of an action bound to no object (a top-level action, or one whose owner key is `global` or `*`). The rule admitted both as dispatcher built-ins on every action; the action door refuses a call carrying either on such an action with `400` before it reads the params, so the tool failed on every call that carried the key.
- **Kept as the door keeps it.** `objectName` stays admitted, and a record key fixed to `null` or `''` carries no record and is not refused. Both keys stay admitted on a binding of an object-bound action.

Fix: remove the key, or bind an action declared on the records' object (`binding.objectName`) to act on records; `os explain ai-tool-binding-input-unknown` prints the rule, and `os migrate meta --from 18` lists the entry `tool-record-object-less-action-record-key-refused`.
