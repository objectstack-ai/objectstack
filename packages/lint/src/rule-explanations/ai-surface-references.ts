// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── AI agent ↔ skill ↔ tool references (`validate-ai-surface-affinity.ts`, `validate-ai-tool-references.ts`) ──

export const AI_SKILL_SURFACE_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'ai-skill-surface-mismatch',
  covers: 'how an agent and its skills must share a surface',
  paragraphs: [
    // The defaults and the `both` arm are held to the rule by its test.
    'An agent binds one product surface, `ask` or `build` (ADR-0063 §1), and a skill declares the ' +
      'surface it belongs to: `ask`, `build` or `both` (ADR-0063 §3). A skill attaches only to an ' +
      'agent of its own surface, and `both` attaches to either (ADR-0064 §3). Each side defaults to ' +
      '`ask` when its `surface` is absent, as the runtime defaults it.',
    'The runtime treats a mismatch as a fast load error: `resolveActiveSkills()` throws on the ' +
      'first incompatible binding, so an agent carrying one fails at chat time with a 500, after the ' +
      'stack parsed, validated and deployed cleanly. Both sides are declared in the same stack, so ' +
      'the contradiction is provable statically, and this is an error with no false positive by ' +
      'construction.',
    'Judged: each name in an agent\'s `skills` that resolves to a skill this stack declares. A name ' +
      'that resolves to no declared skill is skipped, not reported: kernel skills (`schema_reader`, ' +
      'the `ask` and `build` bundles) are registered at run time and invisible to a static read, so ' +
      'resolving names against `stack.skills` alone would flag every one of them.',
    'To fix it, move the skill to an agent of its own surface, or change the skill\'s `surface` to the ' +
      'agent\'s. Declare `surface: \'both\'` only for a genuinely shared, read-only capability, since ' +
      'a `both` skill attaches to an agent of either surface.',
  ],
};

export const AI_SKILL_TOOL_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'ai-skill-tool-unresolved',
  covers: 'how a skill tool name resolves, and why it only warns',
  paragraphs: [
    // The four sources are held to the rule by its test, each one silencing it; the wildcard
    // refusal is held to `ai-skill-tool-wildcard` by the same test.
    'A `skill.tools` entry resolves, in order, against the stack\'s own `stack.tools` names; ' +
      '`PLATFORM_PROVIDED_TOOL_NAMES` (`@objectstack/spec/system`), the tools the cloud AI runtime ' +
      'registers at boot; `MCP_DOOR_TOOL_NAMES` (same module), every tool the MCP door registers ' +
      '(its record, file, action, federation and dataset tools), only for a skill offered over MCP: ' +
      'a door tool no cloud package registers, such as `run_action` or `read_file`, is absent from an ' +
      'in-product turn, so a skill kept out of MCP (`mcpPrompt: false`) is still reported for naming ' +
      'one, by a verdict that says the name resolves over MCP only; and the materialised action tools, ' +
      'one per declarative action in `stack.actions` or any object\'s `actions` (ADR-0109: the default ' +
      'path declares no tool record at all), named `action_<object>__<action>` for an action bound to an ' +
      'object (shortened past 64 characters, as `actionToolName` in `@objectstack/spec/ai` spells it) and ' +
      '`action_<name>` for a top-level one; the old `action_<name>` spelling of an object-bound action ' +
      'still resolves. A trailing-wildcard entry (`action_*`, `crm_*`) resolves to nothing in an app ' +
      'skill: it is refused at error as `ai-skill-tool-wildcard`, whose fix lists the names it matches ' +
      'today, because an app (package) skill names each tool it grants one by one. Only the ' +
      'platform\'s own skills, registered in code by the cloud AI runtime, keep the wildcard.',
    // The headless paths are held to the rule by its test, each one materialising.
    'An action materialises as a tool only when it opts in, `ai.exposed: true` with an ' +
      '`ai.description` (ADR-0011) of at least 40 characters, which the model reads, and has a headless ' +
      'path: a declarative `operation: \'update\'`, a `script` action with a target or a body, or an ' +
      '`api` or `flow` action with a target. A `url`, `modal` or `form` action is UI-only and stays ' +
      'human-driven by design: that is a legitimate answer, not a gap, and the skill\'s instructions can ' +
      'recommend the UI action instead. Naming an action\'s tool, `action_<object>__<action>` or ' +
      '`action_<name>`, for an action that exists but never materialises is its own verdict with its ' +
      'own fix (opt it in, or drop the reference), because it is a different mistake from naming a ' +
      'tool that exists nowhere.',
    // Held equal to `PLATFORM_TOOL_FAMILY_PREFIXES` by the rule's test.
    'Family prefixes materialised by the runtime: action_. A materialised tool needs no tool record ' +
      '(the ADR-0109 default path), so backing a name means declaring the action, or referencing a ' +
      'platform tool by its registered name; otherwise remove the name and the instructions that mention ' +
      'it. To run an app action, name each action\'s tool with its qualified spelling, ' +
      '`action_<object>__<action>` (`action_<name>` for a top-level action), rather than `run_action`: the MCP ' +
      'door serves that entry through `run_action`, and the in-product agents call the action tool itself. ' +
      'Ignore the warning only if a runtime plugin outside the platform registry provides the name.',
    // Held to the rule by its test: the verdict fires for the ask product's tools the door lacks, on a projected skill only.
    'A name that resolves can still cost the skill its MCP prompt. The MCP door offers a skill that has ' +
      '`instructions` only on a connection that serves every tool its `tools` names, and the `ask` product\'s ' +
      'data tools missing from `MCP_DOOR_TOOL_NAMES` (`aggregate_data`, `query_data`, `visualize_data`) are ' +
      'served by no MCP connection, so a skill offered over MCP that binds one is withheld from every ' +
      '`prompts/list`; that is its own verdict, naming the tool. Bind only tools both doors serve, or set ' +
      '`mcpPrompt: false` when the skill is written for the in-product agents.',
    'The runtime drops an unresolved name without a word, so the skill\'s instructions promise a ' +
      'capability the agent cannot call, and the assistant improvises or fails when asked to use it. ' +
      'A warning, not an error (ADR-0078\'s advisory-first ratchet): a runtime plugin outside the ' +
      'platform registry can register tools no static read can see, and the runtime tolerates ' +
      'unresolved names on purpose, since a skill may be authored before its tools exist. Judged ' +
      'over the whole stack by `os validate`, `os lint` and `os build`, never at the runtime publish ' +
      'gate, whose per-write snapshot carries neither `stack.tools` nor `stack.actions`.',
  ],
};
