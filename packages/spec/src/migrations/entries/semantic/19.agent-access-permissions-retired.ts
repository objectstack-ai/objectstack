// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #40906 — ADR-0049 enforce-or-remove (ruled void on objectstack-ai/cloud#5023)
// — the D3 entry of the `agent-access-permissions-removed` family. The keys are
// registered in RETIRED_KEYS_BY_MAJOR as `ai/Agent:access` and
// `ai/Agent:permissions`.
export const entry: SemanticMigration = {
  id: 'agent-access-permissions-retired',
  surface: 'agent.access and agent.permissions — removed from the agent',
  replacement:
    'nothing on the agent. Delete both keys. An agent acts as the person who runs it, so it reads and '
    + 'changes only what that person\'s permission sets grant; narrow what a group of people can reach '
    + 'with their permission sets and positions, and decide who may use AI at all in the deployment\'s '
    + 'AI settings',
  reason:
    'ADR-0049: an agent carries no gate of its own. The allow-list and the required-entry list were '
    + 'judged at the chat door only, never at the data, and the agent already acted under its caller\'s '
    + 'permissions, so a person the list kept out could reach the same records without the agent. The '
    + 'D2 conversion `agent-access-permissions-removed` makes each stored or existing source parse by '
    + 'deleting both keys and keeps every other agent key as written. What it cannot decide is whether '
    + 'an agent that named a narrow audience should still ship to everyone who may use AI: that is the '
    + 'author\'s call',
  acceptanceCriteria:
    'No agent declares `access` or `permissions`; each is refused at parse with its prescription, and '
    + 'TypeScript rejects it on an `Agent`. Each agent that declared either is, by the author\'s '
    + 'decision, either kept for everyone who may use AI, with the records it reaches bounded by its '
    + 'caller\'s permission sets, or switched off (`active: false`).',
  conversionIds: ['agent-access-permissions-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['agents'] },
};
