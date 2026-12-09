---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint): an app skill's `tools` may no longer hold a trailing wildcard; `os validate`, `os lint` and `os build` refuse it and list the tools it stands for

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #40364

<!-- adr-0087: registered package-skill-tool-wildcard-refused -->

An app (package) skill names each tool it grants one by one, so an admin can read from the skill what it lets the assistant do. A trailing-wildcard entry in a skill's `tools` (`action_*`, `crm_*`, `describe_*`) is now refused at error as `ai-skill-tool-wildcard`, naming the skill, the entry and the tools it matches today.

**BREAKING** for an app whose skill lists a trailing wildcard in `tools`: `os validate`, `os lint` and `os build` passed the stack and now fail it at error. No switch restores the old behaviour; naming the tools one by one does.

- **Now:** `os validate`, `os lint` and `os build` fail a stack whose skill lists a wildcard in `tools`. The fix line lists the names the wildcard stands for, in the qualified spelling for an object-bound action; a wildcard on the older prefix (`action_convert_*`) lists the qualified name of each object-bound action it matches. `os explain ai-skill-tool-wildcard` says why.
- **Not refused:** the platform's own skills, which are registered in code by the cloud AI runtime and never pass through these commands, keep the wildcard; `SkillSchema.tools` still parses it. A plain tool name, an action's qualified `action_<object>__<action>` name, the older `action_<action>` name and a tool record's name are checked as before.
- **Also:** when a skill names a bare action (`triage_case`) or mistypes an action tool, the "Did you mean" suggestion now offers the action's qualified tool name, `action_<object>__<action>` (spec's `actionToolName`), for an action bound to an object, and says how many more there are when they do not all fit on one line.

Fix: replace each wildcard with the tools the skill calls, one per entry: `tools: ['action_*']` → `tools: ['action_crm_case__triage_case', 'action_crm_case__escalate']`, or a tool record's name. Run `os validate` to see the names a wildcard stands for in your app.
