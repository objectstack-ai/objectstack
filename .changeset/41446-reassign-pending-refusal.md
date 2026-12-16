---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): reassigning a request to someone already pending on its step is refused in the reader's language, naming the person

Clause-②: no
Metadata-protocol: none

An administrator who reassigned a pending approval request to a person already pending on that step was refused with an English sentence naming the person's raw user id, in every console language. The refusal is unchanged (`400 VALIDATION_FAILED`, the request and its approvers untouched) and its English `message` keeps its wording for developers and logs. It now also carries a `userMessage` in the reader's language that names the person by display name (a position by its label), says they are already a pending approver on this step, and asks to choose someone else, for example 「周静已是该步骤的待审批人，请选择其他人。」. When the name cannot be read, the sentence says "the person you chose" and never shows an id or an address. The texts ship in all eleven locales the approvals messages carry.
