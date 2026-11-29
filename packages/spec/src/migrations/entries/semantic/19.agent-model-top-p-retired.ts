// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38396 — ADR-0049 enforce-or-remove — the D3 entry of the `agent.model.topP`
// retirement. The data half is mechanical (the D2 conversion
// `agent-model-top-p-removed` deletes the key, losslessly); what it cannot do
// is the judgement this entry carries: an author who wrote a cutoff wanted the
// agent's answers more or less varied, and only the author can tell whether
// the agent's `temperature` should move instead.
export const entry: SemanticMigration = {
  id: 'agent-model-top-p-retired',
  surface: 'agent.model.topP — left the shape (no runtime sent it to a model); '
    + 'agent.model.model, temperature and maxTokens are unchanged',
  replacement:
    'no nucleus-sampling key: delete `model.topP`, whatever it held. The sampling setting an agent '
    + 'tunes is `model.temperature`, which the runtime applies to every model request',
  reason:
    'ADR-0049 enforce-or-remove: `model.topP` was parsed and never read. The cloud AI runtime, the one '
    + 'runtime that executes agents, builds a model request from the model name, `temperature` and '
    + '`maxTokens` of the `model` block and nothing else, so an agent that declared `topP: 0.5` was '
    + 'answered exactly as one that declared nothing. Authoring now refuses the key with a '
    + 'prescription, and TypeScript rejects it; its old spellings `top_p` and `nucleus` are answered '
    + 'the same way. The D2 conversion `agent-model-top-p-removed` deletes it from existing sources and '
    + 'stored rows, losslessly: no value of it ever changed an answer. What no conversion can decide is '
    + 'whether the author, who wrote a cutoff to make the answers more or less varied, wants the '
    + 'agent\'s `temperature` moved instead',
  acceptanceCriteria:
    'No agent declares `model.topP`, `model.top_p` or `model.nucleus`; the key is refused at parse with '
    + 'its prescription, and TypeScript rejects it. Every agent whose author wanted its answers more or '
    + 'less varied sets `model.temperature` to say so. Every agent parses under the new schema.',
  conversionIds: ['agent-model-top-p-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['agents'] },
};
