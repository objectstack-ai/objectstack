---
'@objectstack/lint': patch
'@objectstack/skills': patch
---

fix(lint, skills): the refused-wildcard fix line names every tool a legacy action prefix reaches, and the published AI skill stops teaching `action_*` in an app skill

Clause-②: no
Metadata-protocol: none

**`@objectstack/lint`: the fix line of `ai-skill-tool-wildcard` no longer under-lists.** A refused wildcard is answered with the tools it stands for. When the wildcard reached an older `action_<action>` spelling that is also a name of its own, the list named only that one tool and left out the object-bound actions the same spelling reaches at run time:

- a top-level action `close` beside `crm_case.close`: `action_close*` listed `action_close`, and now lists `action_close` and `action_crm_case__close`;
- a tool record named `action_convert_lead` beside `crm_lead.convert_lead`: `action_convert*` listed the record, and now lists `action_convert_lead` and `action_crm_lead__convert_lead`.

Only the advisory list changes. The wildcard is refused at error as before, and an exact claim is judged as before: a near-miss of a name of its own (`action_convert_lea`) is still offered that name, `action_convert_lead`.

**`@objectstack/skills`: `skills/objectstack-ai/SKILL.md` names every tool.** Its Skills section listed `action_*` among the names a skill's `tools` may hold. `os validate`, `os lint` and `os build` refuse a trailing wildcard in an app (package) skill, so the bullet now says to name every tool in `tools` (a platform tool, the stack's action tool or a `stack.tools` record), that `os validate` warns on any other name and that it refuses a wildcard. The file's token count is unchanged at its ceiling, 2243: the new clause is paid for by the `action_*` entry and the rule id that stood beside the warning, which `os validate` prints with it.

The AI pages of the docs (`tools`, `agents`, `actions-as-tools`, `connect-mcp`) say the same: an app skill names each action tool, in its `action_<object>__<action>` spelling, and the wildcard is a pattern of the platform's own skills.

Nothing to change in an app that already names its tools. An app whose skill still lists a wildcard is told the names to write by `os validate`.
