---
'@objectstack/lint': patch
'@objectstack/mcp': patch
---

feat(lint): warn when an AI-exposed action's button condition is its only guard on a record's state

Clause-②: no
Metadata-protocol: none

An action's `visible` and `disabled` conditions hide or grey its button in the console. No door that runs the action reads them: an agent calling `run_action` over MCP, or a client calling the REST action route, runs the action whatever the condition answers. So an action exposed to AI with `visible: record.status == 'open'` still runs on a paid invoice. The behaviour of `visible`, `disabled` and `uiReadonly` does not change.

- **`@objectstack/lint`.** A new warning, `action-visible-only-guard`, from `os validate`, `os build` and `os lint`. It is reported for an action with `ai.exposed: true` whose `visible` or `disabled` condition reads `record.FIELD` when no validation of the action's object names any of those fields. A validation counts if it names the field in `field` or `fields`, or reads it in its `condition` or `when`, including the `then` and `otherwise` of a `conditional` rule and validations added by object extensions. Any hook on the object counts as a guard, because a hook's body cannot be read without running it. Add a validation rule over the field when the action must be refused in that state. `os explain action-visible-only-guard` gives the full reasoning. The warning is not given when metadata is saved: the saved snapshot carries no hooks.
- **`@objectstack/mcp`.** `list_actions`' description now tells an agent that an action's `visible` / `disabled` condition only hides or greys its button, that `run_action` does not check it, and that the validations `describe_object` lists are what refuse a write on a record's state. The `tools/list` response is 3 bytes smaller (39,503 to 39,500).

Nothing is refused that was admitted before.
