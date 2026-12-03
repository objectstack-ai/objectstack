// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [cloud ADR-0118 D5] A narrowing of three doors, not of any key: an app
// (package) whose skills on the `ask` surface add up to more than
// PACKAGE_SKILL_TEXT_CAP characters fails `os validate` / `os build`, and a
// skill save that adds text to such an app is refused. No key is added,
// removed or re-shaped and no stored row changes, so no tombstone and no D2
// conversion: which skill text to cut is the author's judgement. The question
// is whether the stack declares skills at all.
export const entry: SemanticMigration = {
  id: 'app-skill-text-over-cap-refused',
  surface:
    'An app (package) whose active skills with surface ask or both (or no surface, which defaults to ask) add up to more '
    + 'than 8,000 characters of skill text (PACKAGE_SKILL_TEXT_CAP in @objectstack/spec/ai). One skill counts as '
    + 'the section the ask agent composes for it: the heading line with its label and name, its description, its '
    + 'instructions and its Tools line (composeSkillSection). os validate and os build fail such an app; the '
    + 'metadata save door (Studio, PUT /api/v1/meta/skill/NAME, an MCP draft save) refuses a skill save after which '
    + 'the app it lands in is over the cap and higher than before',
  replacement:
    'Bring the app within 8,000 characters: shorten its skills\' description or instructions, drop tools a skill '
    + 'does not need from its tools list, set surface: \'build\' on a skill the ask agent does not need, or set '
    + 'active: false on a skill the app does not need. A save '
    + 'that lowers an app already over the cap is accepted, so a stored app can be trimmed one skill at a time.',
  reason:
    'The hosted ask agent puts every skill an app binds on the ask surface into its system prompt and caps that '
    + 'text per app. An app over the cap built and saved without a word, and its rules then did not all reach the '
    + 'agent. The cap and its one measure are now declared in the spec, so os validate, the build, the save door, '
    + 'Studio and the runtime count the same characters. Skills already stored are not rewritten: there is no '
    + 'mechanical answer to which text an author would cut.',
  acceptanceCriteria:
    'os validate --json on a stack whose one app binds 8,520 characters of ask skill text exits 1 with one errors '
    + 'row naming the app, total 8520 and cap 8000, and os build writes no artifact; the same '
    + 'stack at 8,000 characters validates. A skill save that would bring a package from 5,000 to 8,520 characters '
    + 'answers 422 INVALID_METADATA naming 8,520 / 8,000 and stores nothing; the same save at 3,000 characters is '
    + 'stored. Studio\'s Skills page shows each app\'s total against the cap, in red when over.',
  relevantWhen: { kind: 'stack-declares', keys: ['skills'] },
};
