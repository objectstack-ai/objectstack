---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

feat(console): the chat reads the in-app `pending_confirmation` answer beside the stored `pending_approval` one

Clause-②: no
Metadata-protocol: none

The in-app assistant's pending answer is moving from `{ status: 'pending_approval', pendingActionId }` to `{ status: 'pending_confirmation', pendingId }` (`ActionConfirmationPending` in `@objectstack/spec/contracts`). The console now draws the approval card for either answer: `detectPendingApproval` is the one recogniser for both, and each status pairs with its own id key only, so `pending_confirmation` with `pendingActionId` (or `pending_approval` with `pendingId`) is not read as a pending answer. A conversation stored with the old answer still shows its approval card, and Approve and Reject still reach its item. The id still arrives on the tool invocation as `pendingActionId`.

The chat's local message cache now writes the current answer (`pending_confirmation` with `pendingId`) when it saves a pending approval. Entries an earlier console cached with the old answer still restore.

Nothing changes on the server, in the routes or in the spec, and no export is added or removed.
