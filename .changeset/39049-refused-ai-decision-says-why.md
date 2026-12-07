---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

fix(plugin-chatbot): a refused AI approve or reject says why, not "HTTP 403"

Clause-②: no
Metadata-protocol: none

The approve and reject doors answer a refusal with the error envelope `{ success: false, error: { code, message, details: { reason } } }`. The chat's inline confirmation card read `error` only when it was a bare string, so every refusal drew `Approval failed: HTTP <status>`, a rejection included.

- `details.reason: 'pending_action_session_required'` (the request was not admitted by the person's own signed-in session) now draws a localized sentence, new key `aiApprovals.sessionRequired`, in the chat card and in the AI Approvals inbox alike.
- Any other refusal draws the server's own `error.message`; a bare-string `error` is still shown as it was.
- With no usable body the fallback names the button pressed: a failed rejection reads `Rejection failed: HTTP <status>`, never `Approval failed`.
- `ToolDecisionState`'s `error` arm gains an optional `reason`, the server's `details.reason`, for a host that draws its own card.
- The `headers` option docs of `useHitlInChat` and `usePendingActions` no longer offer `Authorization` as an example: the decision doors refuse an API key or service token there, whoever it resolves to.
