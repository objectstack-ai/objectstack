// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0164 D1 and point 1 — a customer package's agent is bounded, and the
// build refuses what it used to warn on. A structured TODO, not a D2
// conversion: each fix is the author's choice of a new name or a skill.
// `access` / `permissions` were bounds here until the keys themselves were
// retired (#40906, entry `agent-access-permissions-retired`): one prescription
// per retired key, the tombstone's, so this entry no longer names them.
export const entry: SemanticMigration = {
  id: 'customer-agent-bounds-refused',
  surface:
    'agents[] of a package whose manifest scope is not system or cloud: an agent named ask, build, data_chat or '
    + 'metadata_assistant; surface: \'build\'; skills[] naming a skill whose surface is '
    + 'build. Judged by os validate, os build and os lint, by the metadata publish door for agent writes, and by '
    + 'the install-local door for every package it receives whatever its scope (422 VALIDATION_ERROR, nothing '
    + 'installed); publish and install also refuse a skill name the environment (or, at install, the package) '
    + 'does not hold',
  replacement:
    'Rename the agent (for example name: \'case_triage\') and update what names it; remove surface or write '
    + 'surface: \'ask\'; name an ask-surface skill, or set the skill\'s surface to '
    + '\'ask\' or \'both\'',
  reason:
    'ADR-0164 D1 opens the agent type to customer authoring within bounds, and its point 1 holds the bounds at '
    + 'publish, at package build and at install, and all three refuse them. The rule agent-authoring-withdrawn '
    + 'used to warn on every agent a '
    + 'stack declared; it now refuses, at error, the agents outside the bounds and accepts the rest. A platform '
    + 'agent name would shadow a platform agent, surface build is the platform\'s authoring product, and a '
    + 'build-surface skill never binds to an ask agent. No conversion is registered: a new name and a replacement '
    + 'skill are the author\'s choice.',
  acceptanceCriteria:
    'os validate and os build report no agent-authoring-withdrawn finding. Every agent a customer package declares '
    + 'has a name other than ask, build, data_chat and metadata_assistant, no surface: \'build\', and only '
    + 'ask-surface skills.',
  relevantWhen: { kind: 'stack-declares', keys: ['agents'] },
};
