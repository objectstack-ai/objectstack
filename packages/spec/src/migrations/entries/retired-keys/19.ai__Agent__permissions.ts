// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #40906 — ADR-0049 enforce-or-remove, ruled void on objectstack-ai/cloud#5023:
// `agent.permissions`, the entries a caller had to hold all of to use the
// agent. An agent carries no gate of its own; it acts as the person who runs
// it, and the AI seat stopped riding in this list (cloud#5682). Tombstoned
// with `retiredKey()` on the strict `AgentSchema`; D2:
// `agent-access-permissions-removed`; D3: `agent-access-permissions-retired`.
export const entry = 'ai/Agent:permissions';
