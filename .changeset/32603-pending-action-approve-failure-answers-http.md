---
'@objectstack/spec': minor
'@objectstack/client': patch
'@object-ui/plugin-chatbot': patch
---

fix(spec)!: an approved AI pending action whose execution fails answers the execution's own non-2xx, not a 200 with `status: 'failed'`

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered ai-pending-action-approve-failure-answers-http -->

**BREAKING** narrowing of the `POST /api/v1/ai/pending-actions/:id/approve` answer and of the `IActionConfirmationService.approve` outcome. No metadata an author writes changes.

Failures speak HTTP. An approved call whose execution fails used to answer `200` with `{ status: 'failed', error }`, so a caller that checked `res.ok` (the console's generic `api` action among them) reported the failed write as a success. It now answers the execution's own status and ADR-0112 error envelope, the same code and message the action door gives the same call: a refused write `4xx`, a crash `5xx`. `error.details` carries the execution's own details plus `pendingAction` (`{ id, status: 'failed', decided_by, decided_at }`, `ApproveAiPendingActionFailureDetailsSchema`): the approval is spent, the item is `failed`, and approving it again does not run it again. A refusal that decides nothing (another person, an API key, a lapsed item) carries no `pendingAction`. A 2xx answers `executed` or `held` only.

- FROM `const out = await client.ai.pendingActions.approve(id); if (out.status === 'failed') show(out.error)` TO `try { await client.ai.pendingActions.approve(id) } catch (err) { if (err.details?.pendingAction) show(err.message) }`. A raw `fetch` reads `!res.ok` and `body.error.details.pendingAction`.
- `ApproveAiPendingActionResponseSchema`: `status` is `'executed' | 'held'`; the `error` member is retired.
- Hosts that implement `IActionConfirmationService`: `ActionConfirmationApproveOutcome` is now a union whose `failed` branch requires `error` and `failure` (`ActionConfirmationFailure`: `httpStatus`, `code`, `message`, `userMessage?`, `details?`). FROM `return { status: 'failed', error }` TO `return { status: 'failed', error, failure }`, copying `failure` from `dispatchAction` / `dispatchActionResume`'s `status` and `body.error` where the action door answered; where the execution threw with no door answer, a throw that declares its own status and code keeps them (`resolveThrownHttpError`, `@objectstack/types`) and only one that declares none is `500 INTERNAL_ERROR`. The approve route answers `failure.httpStatus` with an envelope whose `details` are `failure.details` plus `pendingAction`.
- `@object-ui/plugin-chatbot`: the in-chat approval card and the AI Approvals inbox read the failure from the non-2xx answer. The inbox says "Action failed during execution" before the server's reason. The card no longer draws a 2xx status it does not know as a success: it draws an error and does not continue the conversation. `onDecided` is typed with what it was always handed on a non-2xx: the new exported `DecisionFailureOutcome` (`{ id, status: 'failed', error }`), synthesized by the hook, beside the two wire responses.

`os migrate meta` lists the entry `ai-pending-action-approve-failure-answers-http` for host code.
