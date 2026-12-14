// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { stripKeys } from '../shared.js';

/**
 * An agent's two gates — `agent.access` and `agent.permissions` — leave the
 * spec (protocol 19, #40906; ADR-0049 enforce-or-remove, ruled void on
 * objectstack-ai/cloud#5023).
 *
 * `access` was an allow-list (user ids or positions, any one of which admitted
 * the caller) and `permissions` a list of entries the caller had to hold all
 * of. An agent carries no gate of its own any more: it acts as the person who
 * runs it, under that person's permission sets, and whether a person may use
 * AI at all is the deployment's setting (the AI seat). Cloud's chat door
 * stopped reading `access` (cloud#5690) and the AI seat stopped riding in
 * `permissions` (cloud#5682) before the keys left; no agent the platform ships
 * declares either. Authoring now refuses both keys by name (`retiredKey`,
 * ai/agent.zod.ts).
 *
 * One edit: each key is deleted from each `agents[]` entry, whatever it holds
 * — a list of names, an empty list, or anything else. Every other key of the
 * agent stays. One notice per key deleted.
 *
 * ⛔ What it does NOT do: move an entry onto a permission set, a position or
 * the AI seat. Whether an agent that named a narrow audience should still be
 * shipped is the author's decision; the D3 entry
 * `agent-access-permissions-retired` carries it.
 *
 * Idempotent by construction: `stripKeys` skips an absent key and hands the
 * input back by reference. Retired from the load path: an author is refused at
 * parse with the prescription; data at rest (`applyConversionsToStoredItem`),
 * built artifacts and `os migrate meta` replay it.
 */
const agentAccessPermissionsRemoved: MetadataConversion = {
  id: 'agent-access-permissions-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'agent.access / agent.permissions',
  summary:
    "agent keys 'access' and 'permissions' removed: an agent carries no gate of its own — it acts as the "
    + "person who runs it, under that person's permissions, and whether a person may use AI is the "
    + "deployment's setting. Both keys are deleted; every other agent key stays",
  apply(stack, emit) {
    return mapCollection(stack, 'agents', (agent, path) => stripKeys(agent, ['access', 'permissions'], emit, path));
  },
  fixture: {
    before: {
      agents: [
        {
          // Both gates, as a 19.0.0 author could write them: both deleted.
          name: 'hr_agent',
          label: 'HR',
          access: ['hr_team', 'user_42'],
          permissions: ['hr_reader'],
        },
        {
          // An empty allow-list is deleted all the same.
          name: 'open_agent',
          label: 'Open',
          access: [],
        },
        {
          // `permissions` alone; the agent's live keys ride through.
          name: 'ops_agent',
          label: 'Ops',
          active: false,
          permissions: ['ops_admin', 'ops_reader'],
        },
        // Already canonical: rides through untouched.
        { name: 'plain_agent', label: 'Plain' },
      ],
    },
    after: {
      agents: [
        { name: 'hr_agent', label: 'HR' },
        { name: 'open_agent', label: 'Open' },
        { name: 'ops_agent', label: 'Ops', active: false },
        { name: 'plain_agent', label: 'Plain' },
      ],
    },
    // Four: one per key — `hr_agent`'s two, `open_agent`'s and `ops_agent`'s.
    expectedNotices: 4,
  },
};

export { agentAccessPermissionsRemoved };
