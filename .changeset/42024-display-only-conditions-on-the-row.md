---
'@objectstack/lint': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

feat(mcp): `list_actions` says on an action's own row that its button condition is display-only

Clause-②: yes (widening)
Metadata-protocol: none

An action's `visible` / `disabled` condition only hides or greys its button; `run_action` does not check it. Only the `list_actions` description said so, once for all actions.

- **`list_actions`.** The full row of an action that declares a condition (`list_actions` asked for it by name) now carries `displayOnlyConditions`: `['visible']`, `['disabled']` or `['visible', 'disabled']`. An agent should read the record, or ask its user, before running such an action on it. The expression itself is not listed, because it can read fields the caller is not shown. An action with no condition, or with a plain `true` / `false`, has no such member. The type is `McpActionSummary.displayOnlyConditions` (optional), and the tool's description names it. No run changes: the same calls are accepted and refused as before.
- **`action-visible-only-guard`.** When both `visible` and `disabled` of an action read record fields, the warning's `path` is now the action's own path (`objects[0].actions[1]`). It named only `visible` before. With one condition the path is unchanged.
