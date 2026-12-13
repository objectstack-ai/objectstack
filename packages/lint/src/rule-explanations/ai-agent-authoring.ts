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
  covers: 'what an agent in a customer package may declare',
  paragraphs: [
    PLATFORM_AGENT_ROSTER,
    'Since ADR-0164 D1 an administrator may build an agent in a package the customer writes: a fixed ' +
      'instruction run on one record, answering into one field. It is not a chat agent, and it is ' +
      'bounded: no platform agent name (an alias included), no `surface: \'build\'` (the authoring ' +
      'product is the platform\'s), no `access` or `permissions` (a run acts as the person who started ' +
      'it, ADR-0164 D5, so those keys would decide nothing), and only `ask`-surface skills that exist.',
    'ADR-0164 point 1 holds the bounds wherever an agent enters: at publish, at package build and at ' +
      'install, and all three refuse them. That overturns the earlier ruling that kept this rule a ' +
      'warning, for the declaration of an agent only; the `app.defaultAgent` rules are untouched. At ' +
      'build, a platform package, whose manifest declares `scope: \'system\'` or `scope: \'cloud\'`, ' +
      'is not judged: `ask` and `build` are its own. The install door judges every package, whatever ' +
      'its scope, because a platform package loads in-process and never arrives there.',
    'A build cannot see the skills the AI runtime registers, so it judges only the skills the stack ' +
      'declares and leaves an unknown name to publish and install, where the environment\'s skills ' +
      '(and, at install, the package\'s own) are read and a name none of them carries is refused.',
  ],
};
