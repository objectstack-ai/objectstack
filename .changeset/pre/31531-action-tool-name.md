---
'@objectstack/spec': patch
'@objectstack/lint': patch
---

feat(spec, lint): the AI action tool name lives in spec, and `ai-skill-tool-unresolved` resolves the qualified spelling

Clause-②: yes (widening)
Metadata-protocol: none

An object-bound action's AI tool is named `action_<object>__<action>` (for example `action_crm_lead__convert_lead`); a top-level action's tool stays `action_<action>`. A qualified name longer than 64 characters keeps its first 48 characters after `action_`, then `_`, then 8 lowercase hex characters of FNV-1a 32 over `<object>:<action>`.

- `@objectstack/spec/ai` exports that spelling: `actionToolName({ name, objectName? })`, `legacyActionToolName({ name })` (the old `action_<action>` spelling, which the cloud AI runtime still resolves to every action of that name), and the constants `ACTION_TOOL_PREFIX`, `ACTION_TOOL_OBJECT_SEPARATOR` and `AI_TOOL_NAME_MAX_LENGTH`. `actionToolName` is the cloud AI runtime's function unchanged, pinned to the same test vectors.
- `os validate` / `os lint`: a skill's `tools` entry naming the qualified tool of an AI-exposed, object-bound action now resolves; before, it was reported as `ai-skill-tool-unresolved`. The old `action_<action>` spelling still resolves. A qualified name that puts the action on the wrong object is still reported, and the "names action …, which does not become an AI tool" verdict now fires for an unexposed action in either spelling.

No migration: nothing an author wrote before is refused.
