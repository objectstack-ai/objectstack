// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #37815 — an authored L2 hook body that calls a member the QuickJS sandbox gates
// without that member's token in `body.capabilities`, and an L2 action body
// that does so for a token other than `api.write`, are refused at error as
// `hook-body-capability-undeclared` / `action-body-capability-undeclared`
// (@objectstack/lint), the check `action-body-write-capability-undeclared`
// already makes for an action body's writes. It narrows what the authoring
// doors accept; no key is removed, so there is no tombstone. Measured
// first-party exposure at this change: zero (example apps, platform objects).
// Not converted: whether the body should hold the grant or drop the call is
// the author's choice.
export const entry: SemanticMigration = {
  id: 'hook-and-action-bodies-calling-an-ungranted-gate-refused',
  surface:
    'hooks[].body and actions[].body (an object\'s inline actions[] included) whose body.language is js, on a hook '
    + 'or action saved or published through the metadata doors (PUT /api/v1/meta/hook/NAME, PUT '
    + '/api/v1/meta/action/NAME, an object write, POST /api/v1/packages/PKG/publish-drafts and the per-item publish) '
    + 'or loaded by os validate / os build / os lint, only a body the author wrote (a hook body lowered from an '
    + 'inline handler is not judged, and an action body lowered from an inline target function is judged for its '
    + 'writes alone, as before): a source '
    + 'that calls a member the sandbox gates without its token in body.capabilities. The gates: the '
    + 'ctx.api.object(…) read leaves (api.read), its write leaves (api.write), ctx.api.transaction (api.transaction), '
    + 'ctx.log.debug / info / warn / error (log), ctx.crypto.randomUUID (crypto.uuid), ctx.email.send (email.send), '
    + 'ctx.activity.append (activity.append), and on a hook body ctx.title(FIELD) with an argument (api.read)',
  replacement:
    'Add the token the finding names to the body\'s capabilities (body.capabilities: [\'api.write\', '
    + '\'api.transaction\'] for a body that writes inside ctx.api.transaction), or remove the call. A hook body is '
    + 'never granted email.send: remove its ctx.email.send call and send the mail from an action, a job or a flow. '
    + 'Refused at error as `hook-body-capability-undeclared` or `action-body-capability-undeclared` (422 '
    + 'INVALID_METADATA at the hook and action doors); an action body\'s write without api.write stays '
    + '`action-body-write-capability-undeclared`. A hook written as a handler, or an action written as a target '
    + 'function, needs no change for the other tokens: its lowered body is not judged for them (a later '
    + 'change carries the lowered reading).',
  reason:
    'The sandbox installs each gated member behind its token and refuses a call the body was not granted with 403 '
    + 'INSUFFICIENT_PRIVILEGES at the call site. Every authoring door accepted such a body (only an action body\'s '
    + 'writes were judged), so it deployed clean and then failed at the call every time the hook or action reached '
    + 'it; under a hook\'s default onError abort, the write that ran the hook failed with it. The rule reads the '
    + 'source with strings and comments blanked, without parsing or running it, and judges exactly the gates the '
    + 'sandbox runner installs. A hook body os build lowered from an inline handler is not judged, and an action '
    + 'body it lowered from an inline target function is judged only for api.write, as before: such a grant is the '
    + 'build\'s inference, not the author\'s, and the inference does not yet read every gated shape, so a hook '
    + 'written as a handler and an action written as a target function are unchanged. Stored metadata is not rewritten or '
    + 'refused at boot; the next publish of the hook, action or object is refused with the token named. Such a call '
    + 'never succeeded, so no stored row changes shape. There is no mechanical rewrite: granting a token widens what '
    + 'the body may do, which is the author\'s decision.',
  acceptanceCriteria:
    'Load every hook and action (`os validate` or `os build`): no `hook-body-capability-undeclared` finding at '
    + 'hooks[N].body.capabilities, and no `action-body-capability-undeclared` finding at '
    + 'actions[N].body.capabilities or objects[N].actions[M].body.capabilities. PUT /api/v1/meta/hook/NAME and PUT /api/v1/meta/action/NAME with each such body '
    + 'granted or corrected answer 200, and the call runs instead of answering 403.',
};
