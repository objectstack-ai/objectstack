// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { isDict, stripKeys } from '../shared.js';

/**
 * An agent's nucleus-sampling cutoff — `agent.model.topP` — leaves the spec
 * (protocol 19, #38396; ADR-0049 enforce-or-remove).
 *
 * No runtime ever read it: cloud's AI service, the one runtime that executes
 * agents, builds a model request from the model name, `temperature` and
 * `maxTokens` of the `model` block and nothing else. So no authored value
 * ever reached a model, and the delete is LOSSLESS: authoring now refuses the
 * key by name (`retiredKey`, ai/agent.zod.ts).
 *
 * One edit: the key is deleted from `model`, whatever it holds. Every other
 * key of the block stays, and a block left empty stays as an empty block (an
 * empty `model` block parses: every key in it is optional or defaulted). One
 * notice per agent that carried it. The old alias spellings `top_p` and
 * `nucleus` are not touched: an alias was never a key the schema accepted, so
 * no source that parsed holds one.
 *
 * Independent of `agent-model-provider-removed`, which deletes a different key
 * of the same block: either order gives the same result.
 *
 * Idempotent by construction: `stripKeys` skips an absent key and hands the
 * input back by reference. Retired from the load path: an author is refused at
 * parse with the prescription; data at rest (`applyConversionsToStoredItem`),
 * built artifacts and `os migrate meta` replay it.
 */
const agentModelTopPRemoved: MetadataConversion = {
  id: 'agent-model-top-p-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'agent.model.topP',
  summary:
    "agent model key 'topP' removed: no runtime ever read it — the value was never sent to a model. "
    + 'The key is deleted; the model name, temperature and every other model key stay',
  apply(stack, emit) {
    return mapCollection(stack, 'agents', (agent, path) => {
      const model = agent.model;
      if (!isDict(model)) return agent;
      const next = stripKeys(model, ['topP'], emit, `${path}.model`);
      return next === model ? agent : { ...agent, model: next };
    });
  },
  fixture: {
    before: {
      agents: [
        {
          // A tuned agent: the cutoff goes, the live sampling keys stay.
          name: 'support_agent',
          label: 'Support',
          model: { model: 'gpt-4o', temperature: 0.2, topP: 0.9 },
        },
        {
          // The cutoff alone: the block stays, empty.
          name: 'nucleus_agent',
          label: 'Nucleus',
          model: { topP: 1 },
        },
        {
          // Already canonical, and an agent with no model block at all: both
          // ride through untouched.
          name: 'tuned_agent',
          label: 'Tuned',
          model: { maxTokens: 2000 },
        },
        { name: 'plain_agent', label: 'Plain' },
      ],
    },
    after: {
      agents: [
        { name: 'support_agent', label: 'Support', model: { model: 'gpt-4o', temperature: 0.2 } },
        { name: 'nucleus_agent', label: 'Nucleus', model: {} },
        { name: 'tuned_agent', label: 'Tuned', model: { maxTokens: 2000 } },
        { name: 'plain_agent', label: 'Plain' },
      ],
    },
    // Two: one per agent whose `model` carried the key.
    expectedNotices: 2,
  },
};

export { agentModelTopPRemoved };
