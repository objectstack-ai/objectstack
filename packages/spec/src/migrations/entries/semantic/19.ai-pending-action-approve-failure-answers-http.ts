// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The approve route of a pending action answered an approved call whose
// execution failed as a 200 with `status: 'failed'`; it now answers the
// execution's own non-2xx (failures speak HTTP, ruled on #32603, record
// 6837307082). A structured TODO, not a D2 conversion: no metadata an author
// wrote changes. What moves is host code that implements the
// pending-confirmation service or serves the route, and code that reads the
// route's answer.
export const entry: SemanticMigration = {
  id: 'ai-pending-action-approve-failure-answers-http',
  surface:
    '`POST /api/v1/ai/pending-actions/:id/approve` (`ApproveAiPendingActionResponseSchema`, whose `status` loses '
    + '`failed` and whose `error` member is retired; `ApproveAiPendingActionFailureDetailsSchema`, new), '
    + '`client.ai.pendingActions.approve()`, and `IActionConfirmationService.approve` '
    + '(`ActionConfirmationApproveOutcome`, whose `failed` branch now requires `error` and `failure`) — metadata, '
    + 'including `ai.requiresConfirmation`, is unchanged',
  replacement:
    'Callers: FROM `const out = await client.ai.pendingActions.approve(id); if (out.status === \'failed\') '
    + 'show(out.error)` TO `try { await client.ai.pendingActions.approve(id) } catch (err) { if '
    + '(err.details?.pendingAction) show(err.message) }`: a failed execution rejects with the execution\'s own '
    + 'status, `err.code` and `err.message` (a refused write `4xx`, a crash `5xx`), and `err.details.pendingAction` '
    + '(`{ id, status: \'failed\', decided_by, decided_at }`) says the approval is spent. A raw `fetch` reads '
    + '`!res.ok` and `body.error.details.pendingAction`. A 2xx is `executed` or `held` only. Hosts: FROM `return { '
    + 'status: \'failed\', error }` TO `return { status: \'failed\', error, failure: { httpStatus, code, message, '
    + 'userMessage, details } }`: copied from the action door\'s answer where there is one (`dispatchAction` / '
    + '`dispatchActionResume` return it as `status` and `body.error`; `details` only when they are an object); '
    + 'where the execution threw with no door answer, a throw that declares its own status and code keeps them '
    + '(`resolveThrownHttpError`, `@objectstack/types`) and only one that declares none is `500 INTERNAL_ERROR`; '
    + 'never a status read out of the `error` sentence. The route answers `failure.httpStatus` with the error envelope '
    + 'whose `details` are `failure.details` plus `pendingAction`. Approving an item that is already `failed` does '
    + 'not run it again',
  reason:
    'The route was the one place where a failed write answered 200, against the platform rule that failures speak '
    + 'HTTP. A caller that checks `res.ok`, the generic api action of the console among them, reported the failed '
    + 'write as a success. No conversion applies: no metadata changes, and the work is in host code and in readers '
    + 'of the route. ADR-0112 / ADR-0087.',
  acceptanceCriteria:
    'Approving an item whose call is refused answers the refusal\'s own 4xx, and one whose call crashes a 5xx, each '
    + 'with `error.details.pendingAction.status === \'failed\'`; the item reads `failed` afterwards, and approving '
    + 'it again runs nothing. A refusal that decides nothing (another person, an API key, a lapsed item) carries no '
    + '`pendingAction`. Nothing in your code reads `status === \'failed\'` from a 2xx approve answer (TypeScript '
    + 'refuses it).',
};
