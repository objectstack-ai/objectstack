---
"@object-ui/plugin-chatbot": patch
---

Clause-②: yes
Metadata-protocol: none

AI chat: after a press on Approve or Deny that failed for a passing reason, the approval card says what went wrong and keeps its buttons while the action still waits.

Before, any failed press took the buttons away until the page was reloaded, although the action still waited. Now a `5xx`, a lost answer, `401`, `408`, `425`, `429` or `409` makes `useHitlInChat` read the action's row again: still `pending` keeps the buttons, and a settled row draws its outcome. An approved call whose run failed (`error.details.pendingAction`) and any other refusal draw no buttons.

The `error` member of the exported `ToolDecisionState` gains an optional `stillPending`. A host that draws its own card shows its buttons for an `error` decision only when `stillPending` is `true`.

On a record-write card, once **Open the full form** is pressed the card offers no Confirm, even when the cancel sent with that press fails, so a record saved in the form is not written a second time.
