// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// cloud#5879 — the metadata publish door judges a customer agent's skills[] by
// the rule its hosted run resolves them with (ADR-0150 D3 over the agent's
// package; an own skill switched off still holds its name, ruling Q12 = A of
// the cloud#5023 decision record). A structured TODO, not a D2 conversion:
// which fix applies is the author's choice. No key is added, removed or
// re-shaped; os validate, os build and the install-local door are unchanged.
export const entry: SemanticMigration = {
  id: 'customer-agent-skill-unresolved-refused',
  surface:
    'agents[].skills[] at the metadata publish door for agent writes. For an agent bound to a package: a name '
    + 'only a package outside the agent package\'s declared dependencies holds; a name more than one package in '
    + 'reach holds, or a built-in skill beside a package holder in reach; a name whose skill the agent\'s own '
    + 'package (or its customization pair, for a module its App\'s pair) holds with active: false. For an agent '
    + 'bound to no package, judged environment-wide: a name more than one package holds, or a built-in skill beside a '
    + 'package holder, or (a decided case) an environment skill of the name switched off, since the environment is '
    + 'that agent\'s home. For either: a name '
    + 'resolving to a skill whose surface is not ask or both. Each is one finding at agents[i].skills[j]',
  replacement:
    'Declare the holding package as a dependency of the agent\'s package; rename one of two same-named skills; '
    + 'switch the own skill back on (active: true); or remove the name from skills[]',
  reason:
    'The publish door only asked whether a skill of the name existed anywhere, while the hosted run resolves '
    + 'each name for the agent\'s package and fails a run whose skill does not resolve, writing nothing. An '
    + 'agent could publish with a skill its every run refused. Both now ask one function, resolveAgentSkillName '
    + 'in @objectstack/metadata-core. A switched-off own skill still holds the name, so no other skill of the '
    + 'name stands in for it. No conversion is registered: the fix is the author\'s choice.',
  acceptanceCriteria:
    'Publishing the agent reports no customer agent skill finding: every name in skills[] resolves for the '
    + 'agent\'s package (environment-wide for an agent bound to none) to one active ask-surface (or both) '
    + 'skill: its own, its pair\'s, a single declared dependency\'s, the environment\'s, or a built-in one.',
  relevantWhen: { kind: 'stack-declares', keys: ['agents'] },
};
