// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [#38951 comment 7506563293, ruling 2] A narrowing of three doors, not of any
// key: an app (package) skill whose `tools` holds a trailing-wildcard entry
// fails `os validate` / `os lint` / `os build` (lint rule
// `ai-skill-tool-wildcard`). `SkillSchema.tools` still parses the wildcard,
// because the platform's own skills, registered in code by the cloud AI
// runtime, keep it; no key is added, removed or re-shaped and no stored row
// changes, so no tombstone and no D2 conversion: which tools a skill means to
// grant is the author's judgement. The question is whether the stack declares
// skills at all.
export const entry: SemanticMigration = {
  id: 'package-skill-tool-wildcard-refused',
  surface:
    'An app (package) skill whose tools list holds a trailing-wildcard entry (action_*, crm_*, describe_*): one '
    + 'entry ending in * that stands for every tool whose name starts with what comes before it. os validate, '
    + 'os lint and os build refuse such a stack at error with rule ai-skill-tool-wildcard, naming the skill, the '
    + 'entry and the tools it matches today. The platform\'s own skills, registered in code by the cloud AI '
    + 'runtime, keep the wildcard, and SkillSchema.tools still parses it',
  replacement:
    'Replace each wildcard with the tools the skill calls, one per entry: an object-bound action by its '
    + 'qualified tool name action_OBJECT__ACTION (actionToolName in @objectstack/spec/ai; action_NAME for a '
    + 'top-level action), a platform tool by its registered name, or a tool record by its name. '
    + 'tools: [\'action_*\'] becomes tools: [\'action_crm_case__triage_case\', \'action_crm_case__escalate\']. '
    + 'The refusal\'s fix line lists the names the wildcard stands for in the app today.',
  reason:
    'An admin reads from an app skill what it lets the assistant do, and a wildcard does not say: it grants '
    + 'whatever tools match on the day the skill runs, including actions added after the skill was reviewed. '
    + 'App skills now name each tool they grant. A wildcard already written cannot be expanded mechanically, '
    + 'because the tools it should grant are the author\'s choice, not every tool it matches.',
  acceptanceCriteria:
    'os validate on a stack whose one skill lists tools [\'get_record\', \'describe_*\'] exits 1 with one '
    + 'error, rule ai-skill-tool-wildcard at skills[0].tools[1], whose fix lists describe_metadata and '
    + 'describe_object; the same stack with tools [\'get_record\', \'describe_object\'] validates. A skill '
    + 'naming a bare object-bound action is offered its qualified action_OBJECT__ACTION tool name.',
  relevantWhen: { kind: 'stack-declares', keys: ['skills'] },
};
