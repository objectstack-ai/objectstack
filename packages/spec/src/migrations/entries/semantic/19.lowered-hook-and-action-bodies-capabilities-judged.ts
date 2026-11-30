// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38690 — `hook-body-capability-undeclared` and
// `action-body-capability-undeclared` (@objectstack/lint) now judge an L2 body
// the build lowered from an inline hook `handler` or action `target` function
// the way they judge an authored one. Until now a lowered hook body was not
// judged, and a lowered action body was judged for `api.write` alone, because
// the build's capability inference did not yet read every gated shape the rule
// reads; it does now (`api.transaction` and reads through a bound handle, then
// the member aliases). It narrows what the authoring doors accept; no key is
// removed, so there is no tombstone. Measured first-party exposure at this
// change: zero (the example apps and the first-party connector apps, loaded,
// normalized and lowered as `os validate` does). Not converted: whether the
// body should hold the grant or drop the call is the author's choice.
export const entry: SemanticMigration = {
  id: 'lowered-hook-and-action-bodies-capabilities-judged',
  surface:
    'hooks[].body and actions[].body (an object\'s inline actions[] included) whose body.language is js and that os '
    + 'build / os verify lowered from an inline hook handler or action target function, as loaded by os validate / '
    + 'os build / os lint or saved through the metadata doors (PUT /api/v1/meta/hook/NAME, PUT '
    + '/api/v1/meta/action/NAME, an object write, the package publish doors) with the string handler or target the '
    + 'build left beside the body: a source that calls a member the sandbox gates without its token in '
    + 'body.capabilities, for every token (an action body\'s writes were already judged)',
  replacement:
    'Nothing to change for a handler or target function the build lowers: the build infers the grant from every '
    + 'gated call the rule reads (ctx.MEMBER, a local bound once to it, a destructure off ctx, a handle bound once '
    + 'to ctx.api.object(…)), so its lowered body carries the token. A build artifact whose lowered body lost a '
    + 'token, or a call spelled in a shape the build does not read, is refused at error as '
    + '`hook-body-capability-undeclared` or `action-body-capability-undeclared` (422 INVALID_METADATA at the hook '
    + 'and action doors): rebuild the artifact, spell the call off ctx directly, or write the body yourself with the '
    + 'token in body.capabilities.',
  reason:
    'The sandbox refuses a call the body was not granted with 403 INSUFFICIENT_PRIVILEGES at the call site, whether '
    + 'the author or the build wrote the grant. A lowered body was exempt from the check because its grant was the '
    + 'build\'s inference and that inference missed shapes the rule reads, so a finding there would have named a '
    + 'grant the build forgot. The inference now reads every gate through every receiver the rule reads, pinned '
    + 'against the rule\'s own gate table, so a lowered body the rule refuses is one that fails at the call every '
    + 'time it runs, and the exemption only hid that failure until runtime. Stored metadata is not rewritten or '
    + 'refused at boot; the next publish of the hook, action or object is refused with the token named. Such a call '
    + 'never succeeded, so no stored row changes shape.',
  acceptanceCriteria:
    'Run `os validate` or `os build` over a stack with inline hook handlers and action target functions: no '
    + '`hook-body-capability-undeclared` finding and no `action-body-capability-undeclared` finding. PUT '
    + '/api/v1/meta/hook/NAME and PUT /api/v1/meta/action/NAME with a rebuilt artifact\'s hook or action answer 200.',
};
