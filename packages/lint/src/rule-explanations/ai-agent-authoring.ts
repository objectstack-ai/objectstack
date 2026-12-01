// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── AI agent authoring (`validate-ai-agent-authoring.ts`) ──────────────────

/**
 * The platform agent roster and its aliases (all three ids). The aliases are
 * held to the rule's own table by its tests, which run the rule on each.
 */
const PLATFORM_AGENT_ROSTER =
  'The kernel ships exactly two agents, `ask` and `build`, and the surface the user is in binds one ' +
  '(ADR-0063 §2). Their retired spellings — `data_chat` for `ask`, `metadata_assistant` for ' +
  '`build` — are registered one way in the alias registry at plugin init: resolution only, kept ' +
  'for old bookmarks and persisted `agent_id`s, never separate records, and the agent catalog ' +
  'shows each agent once under its canonical name.';

/** How an app reaches the platform agents without an agent of its own — the two agent ids it fixes. */
const SKILLS_ATTACH_BY_SURFACE =
  'A capability or persona an app wants from an agent is authored as skills: a skill attaches to the ' +
  'platform agent (`ask` or `build`) by `surface` affinity, not through a custom agent or a custom ' +
  '`defaultAgent` value, so the skills a stack declares reach the agent that serves their surface.';

export const DEFAULT_AGENT_LEGACY_ALIAS_EXPLANATION: RuleExplanation = {
  rule: 'default-agent-legacy-alias',
  covers: 'why a retired agent alias is the wrong spelling',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    'So an aliased `defaultAgent` is not broken: it resolves, and the app gets the agent it meant. ' +
      'What is wrong is the spelling in the artifact, and it is also the weaker pin: resolution ' +
      'depends on the owning package\'s in-process alias registration having run, which the ' +
      'canonical id does not. A warning for that reason, and an id of its own beside ' +
      '`default-agent-outside-roster`, because an alias resolves and an unknown name does not.',
  ],
};

export const DEFAULT_AGENT_OUTSIDE_ROSTER_EXPLANATION: RuleExplanation = {
  rule: 'default-agent-outside-roster',
  covers: 'what an app\'s defaultAgent resolves against',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    '`app.defaultAgent` is resolved against those two names and their aliases only. An unrecognized ' +
      'name is not rejected: it silently falls back to the platform default at runtime (ADR-0063 ' +
      '§1), so the pin has no effect and the value drifts from what actually serves the app.',
    'The key is a plain snake_case identifier in the schema, so any value parses, validates and ' +
      'builds. The check is a warning rather than a schema enum on purpose: narrowing the key is a ' +
      'breaking authoring change ADR-0063 already walked back once.',
    SKILLS_ATTACH_BY_SURFACE,
  ],
};

export const AGENT_AUTHORING_WITHDRAWN_EXPLANATION: RuleExplanation = {
  rule: 'agent-authoring-withdrawn',
  covers: 'why a stack-declared agent never runs',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    'ADR-0063 §2 withdrew tenant and app-package custom agents: third parties extend the platform ' +
      'by authoring skills. The runtime enforces it on both paths — `listAgents()` filters ' +
      'non-platform records out of the catalog and `loadAgent()` refuses them — so a stack-authored ' +
      'agent 404s on chat and cannot be pinned through `app.defaultAgent`: it parses, validates and ' +
      'ships as inert metadata.',
    'A declaration named after a platform agent — `ask`, `build`, or an alias of one — is a ' +
      'different case: it shadows the platform\'s record, which the runtime serves for that name ' +
      'while ignoring this one, so the declaration has no effect and drifts from the platform\'s ' +
      'definition.',
    'A warning, not an error: the platform\'s own packages legitimately author agent records, and ' +
      'the rule cannot tell a platform package from an app package by reading the stack alone — the ' +
      'runtime is what gates. Not a schema refinement either: an existing stack must keep parsing ' +
      '(ADR-0078).',
    SKILLS_ATTACH_BY_SURFACE,
    'Everything an agent carries that a skill does not is persona text, so the useful parts of its ' +
      '`instructions` move into the skills\' own instructions. The skills the agent references ' +
      'already carry its capability, so nothing is lost by dropping the persona.',
  ],
};
