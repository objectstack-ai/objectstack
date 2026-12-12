---
'@objectstack/lint': patch
'@objectstack/plugin-approvals': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(approvals,lint): `validate` reports a `restorePriorValues` that cannot act and a restoring reject that leads to another approval; a refused restore names its cause; the record's activity names the fields a restore put back

Clause-②: yes
Metadata-protocol: none

- **Two flow-lint findings, both warnings that refuse nothing** (ADR-0019 amendment R6). `flow-approval-restore-cannot-act`: an approval node that writes `restorePriorValues: true` in a flow whose start is not a record update; the finding names the start. A node that leaves the key out is not reported. `flow-approval-restore-reject-reapproves`: an approval node whose restore is on (written or by default), in a flow a record update starts, whose `reject` edge reaches an approval node, itself included; the finding names the two ways out, a `revise` edge into an `approval_revise` node, or `restorePriorValues: false` on that node. Both rule ids are exported from `@objectstack/lint`, and `os explain` has an entry for each.
- **A refused restore names its cause.** The administrators' notice, the trail row's fixed sentence and the record's activity entry now tell a refusal by a rule or a hook of the app apart from the platform's three causes: the record could not be read, it kept changing through three attempts, or, on an object without `updated_at`, a value to put back was a list or an object the platform does not write without a condition. Each has its own sentence in every locale the plugin ships.
- **The record's activity entry of a restore, as served, names the restored fields narrowed per reader** (ADR-0019 amendment R5). The restored field names are never stored where a predicate can reach them: the stored entry names no field, and a read resolves them from the restore's own outcome. A reader is served, in the entry's metadata, `restored_fields`, the names (never the values) of the fields put back that they may read, and a reader with a locale reads the line naming them by their labels in that locale, as `GET /meta/object` serves the object's fields ("Restored to the values before submission: Amount, Note", 「已恢复为提交前的值：金额、备注」). A reader who may read none of them reads the plain line, and a field they may not read is absent the way a field never recorded is. A refused entry and one that put back no field name none.
- **An approval that put back no field is not drawn as restored.** Its activity entry reads "No value was put back to before submission".
- **A list's order counts outside multi-value fields.** A `json` or `text` value that differs from its value before submission only in order is now put back; a multi-select, checkboxes, tags or a `multiple: true` field still compares without regard to order.
- **Side-by-side steps whose revise windows overlap** put back the reading taken earliest, not the reading of the request that opened first. A send-back now stamps when its reading was taken (`send_back_read_at`, beside `send_back_reading` in `prior_values_json`).
- **An empty set outside the revise window is decided before the record is read**: no trail row, no answer, no notice, even where the record cannot be read.
- **`ScriptContext.provenance`** (`@objectstack/runtime`) declares `approvalRestoreRequestId` and `approvalRestoreFlowName`, which lowered hook bodies were already handed.
- The approvals door logs a warning where a restore row's fields cannot be read, instead of serving the row without them silently.
- `@objectstack/spec`: the contract's jsdoc names the three platform causes and the refused row's comment; the upgrade note of the changed default no longer lists a value already there among the skipped fields (it counts as put back).
