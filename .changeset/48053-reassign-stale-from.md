---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: a reassign that names an approver who is no longer waiting is refused, and never replaces the whole list

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill describes `from` on a reassign

**BREAKING** for a caller of `POST /api/v1/approvals/requests/:id/reassign` that acts as an administrator or the system and sends a `from` that is not on the request's list of pending approvers. That call used to replace every pending approver with the one person in `to`. When two administrators handed over the same approver, the second call took the other approvers off the request. It is now refused `409 INVALID_STATE`, and nothing is written. Its `userMessage`, in the reader's language, says to reload the request.

**What a caller does.** To move one approver, reload the request and send a `from` that is still in `pending_approvers`. To hand over the whole request, FROM `{ from: 'ANYONE', to: 'NEW' }` TO `{ to: 'NEW' }`: leave `from` out.

- **Not changed:** a reassign without `from`, which the Console sends, works as before, also for a request that waits on nobody. An approver who names a place they do not hold still gets `403 FORBIDDEN`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a reassign call that names an approver who is not waiting -->
