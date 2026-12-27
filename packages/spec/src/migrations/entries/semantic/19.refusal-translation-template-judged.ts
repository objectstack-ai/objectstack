// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the translated refusal sentence judge (#45979):
// a translation of a hook's or an action's declared refusal gets the errors
// the declared sentence gets. Notice only: no key is removed and no D2
// conversion exists, because which name or formatter the translator meant is
// the author's to say.
export const entry: SemanticMigration = {
  id: 'refusal-translation-template-judged',
  surface:
    'the translated sentence of a declared refusal in a translation bundle: `hooks.HOOK.refusals.CODE.message`, '
    + '`objects.OBJECT._actions.ACTION.refusals.CODE.message`, `globalActions.ACTION.refusals.CODE.message`, and '
    + '`.reasons.REASON.message` under each. Refused as `expression-invalid` by os validate / lint / build where the '
    + 'declared sentence would be: a hole with an unknown formatter, a hole over a name the entry\'s `params` does not '
    + 'declare (any hole, where it declares none), a hole holding logic, an empty hole, a `currency` formatter with no '
    + 'code, and a single-brace `{name}` token',
  replacement:
    'Copy the hole from the declared sentence: `{{ NAME }}` or `{{ NAME | formatter }}` over a name in the entry\'s '
    + '`params`, with a formatter the finding lists. The finding names the locale, the key and the hole',
  reason:
    'The translation is picked first and its holes filled after, so a slip in it reached only the readers of that '
    + 'language: they read the braces, or a gap where the value belongs, while validation passed on the declared '
    + 'sentence alone. At run time a translation whose holes do not render now falls back to the declared sentence, '
    + 'filled, and the server log names the key and the locale. Stored translations are not rewritten or refused.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error at a translated refusal sentence; a refusal thrown for a reader of '
    + 'each translated language shows a sentence with no braces.',
  relevantWhen: { kind: 'stack-declares', keys: ['translations'] },
};
