// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for the literal reader of a hook's or action's code reading past
// a regular expression (`maskedSource` in `data/hook-refusal-codes.ts`). It
// narrows what a save accepts; no key is removed, so there is no tombstone and
// no D2 conversion: whether to declare the name or use another is a judgement.
export const entry: SemanticMigration = {
  id: 'undeclared-code-after-regular-expression-refused',
  surface:
    'hook.body.source / hook.handler on a hook that declares refusals or texts, or has batch: true, and '
    + 'body.source of a type: script action that declares refusals or texts: an undeclared refusal code, refusal '
    + 'reason or text key, or a ctx member that a batch hook does not have, written literally after a regular '
    + 'expression that holds // or a quote',
  replacement:
    'Declare the code under refusals.CODE, the reason under refusals.CODE.reasons.REASON or the key under '
    + 'texts.KEY, or use a declared one. In a batch hook, go through ctx.records as the message says.',
  reason:
    'The save refuses an undeclared name that the code writes literally. The reader did not know regular '
    + 'expressions: it took the // in one for a comment, and a quote in one for the start of a string, so a name '
    + 'after it passed the save, and the runtime answered the throw or the text as a fault when the code ran. The '
    + 'save now refuses it with the sentence it has for any other line. There is no mechanical rewrite: the code '
    + 'already failed at run time there, and whether to declare the name or use another is a judgement.',
  acceptanceCriteria:
    'os validate reports no issue at body.source or handler for any hook or action that declares refusals or '
    + 'texts, or for any hook with batch: true.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
