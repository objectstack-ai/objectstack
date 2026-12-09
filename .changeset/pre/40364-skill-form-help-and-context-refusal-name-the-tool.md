---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@objectstack/mcp': patch
---

fix(spec, platform-objects, mcp): the skill form help and the `context` refusal tell an app author to name the tool, not to write a wildcard

Clause-②: no
Metadata-protocol: none

**`@objectstack/spec`: the refusal of a skill that sets `context` without binding `get_record_context` no longer offers a wildcard.** Its last sentence read ``Add "get_record_context" to `tools` (or a wildcard that matches it), or remove `context`.`` An app (package) skill that followed the parenthesis and wrote `get_record_*` parsed, and `os validate` then refused that entry (`ai-skill-tool-wildcard`). The sentence now reads ``Add "get_record_context" to `tools` by name, or remove `context`.`` Only the message changes: the same skills are refused and accepted as before, and a platform skill's matching wildcard still passes the parse.

**`@objectstack/spec`, `@objectstack/platform-objects`: the help under Tools in the Studio skill form says one tool per entry.** It read `Tool names (supports wildcard: action_*)`. It now reads `Tool names, one per entry (an action on an object as action_<object>__<action>)`, in English and in the ten translated locales the platform ships.

**`@objectstack/mcp`: a source comment that ships in the type declarations spells the action tool name as the README does**, `action_<object>__<action>`.

Nothing to change in an app. A test or a script that matches the old refusal sentence in full needs the new one; the issue's `code` and `path` (`custom`, on `tools`) are unchanged.
