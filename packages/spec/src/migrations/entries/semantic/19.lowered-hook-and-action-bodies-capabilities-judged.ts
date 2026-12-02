// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38690 — `hook-body-capability-undeclared` and
// `action-body-capability-undeclared` (@objectstack/lint) now judge an L2 body
// beside a string hook `handler` or action `target`, lowered by the build or
// written by hand, the way they judge any other body. Until now such a body
// was taken for one the build lowered and skipped (a lowered action body was
// judged for `api.write` alone), because the build's capability inference did
// not yet read every gated call the rule reads; it does now, in each spelling
// the rule reads (`api.transaction` and reads through a bound handle since
// #38653; the member aliases, `?.`, whitespace, the optional call and a
// comment between steps since #38690). It narrows what the authoring doors
// accept; no key is removed, so there is no tombstone. Measured first-party
// exposure at this change: zero (the example apps and the first-party
// connector apps, loaded, normalized and lowered as `os validate` does). Not
// converted: whether the body should hold the grant or drop the call is the
// author's choice.
export const entry: SemanticMigration = {
  id: 'lowered-hook-and-action-bodies-capabilities-judged',
  surface:
    'hooks[].body and actions[].body (an object\'s inline actions[] included) whose body.language is js and that sit '
    + 'beside a string hook handler or action target, lowered by the build (os build / os verify, from an inline '
    + 'handler or target function) or written by hand, as loaded by os validate / os build / os lint or saved '
    + 'through the metadata doors (PUT /api/v1/meta/hook/NAME, PUT /api/v1/meta/action/NAME, an object write, the '
    + 'package publish doors): a source that calls a member the sandbox gates without its token in '
    + 'body.capabilities, for every token (an action body\'s writes were already judged)',
  replacement:
    'A body written by hand beside a string handler or target: declare the token the finding names in '
    + 'body.capabilities (body.capabilities: [\'api.write\', \'api.transaction\'] for a body that writes inside '
    + 'ctx.api.transaction), or remove the call. A handler or target function the build lowers needs no change: os '
    + 'build infers the grant from each gated call in each spelling the rule reads (ctx.MEMBER, a local bound once '
    + 'to it, a destructure off ctx, a handle bound once to ctx.api.object(…), a hook handler\'s destructured '
    + 'context; ?. or whitespace or a comment between steps, the optional call), so its lowered body '
    + 'carries the token. A build artifact whose lowered body lost a token is refused at error as '
    + '`hook-body-capability-undeclared` or `action-body-capability-undeclared` (422 INVALID_METADATA at the hook '
    + 'and action doors): rebuild it, or declare the token. A hook body is never granted email.send: a hook handler '
    + 'that calls ctx.email.send, in any of those spellings, is refused at build by the hook parse; send the mail '
    + 'from an action, a job or a flow.',
  reason:
    'The sandbox refuses a call the body was not granted with 403 INSUFFICIENT_PRIVILEGES at the call site, whether '
    + 'the author or the build wrote the grant. A body beside a string handler or target was exempt from the check '
    + 'because the rule took it for a lowered one, whose grant was the build\'s inference, and that inference missed '
    + 'calls the rule reads, so a finding there would have named a grant the build forgot. The inference now reads '
    + 'each gate of the rule\'s own table, through each receiver and in each spelling the rule reads, pinned '
    + 'spelling by spelling against the rule (each judged ungranted, drawing the finding, and lowered, drawing '
    + 'none), so a lowered body the rule refuses is one whose grant was lost after the build and that fails at the '
    + 'call every time it runs, and a hand-written body it refuses is one that fails the same way. The exemption '
    + 'only hid that failure until runtime. Stored metadata is not rewritten or refused at boot; the next publish of '
    + 'the hook, action or object is refused with the token named. Such a call never succeeded, so no stored row '
    + 'changes shape.',
  acceptanceCriteria:
    'Run `os validate` or `os build` over a stack with inline hook handlers and action target functions: no '
    + '`hook-body-capability-undeclared` finding and no `action-body-capability-undeclared` finding. PUT '
    + '/api/v1/meta/hook/NAME and PUT /api/v1/meta/action/NAME with a rebuilt artifact\'s hook or action, or with a '
    + 'hand-written body beside a string handler or target that declares each token it calls, answer 200.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
