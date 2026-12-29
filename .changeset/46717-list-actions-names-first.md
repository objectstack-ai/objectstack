---
'@objectstack/mcp': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-approvals': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@object-ui/console': patch
---

fix(mcp,runtime)!: `list_actions` answers a short row per action and the full row of one asked for, and `run_action` refuses a list or an object sent as text to a `json` param

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value, export or stored row changes; what narrows is the answer the MCP list_actions tool gives with no arguments, which one more call completes, and one param value an AI caller sends, neither of which has a stored form to rewrite -->

**BREAKING** for a caller that reads a member of a `list_actions` row other than those below, and for an AI caller that sends a `json` param as text. No switch restores the old list.

An MCP client keeps only so much of one tool answer in the conversation. With no arguments `list_actions` answered an administrator 39 to 46 KB on the example apps, most of it the platform's own actions, so the agent lost the app's actions among them. The same list is now 14 to 16 KB there, and a test holds the example apps to 16 KB. It grows with an app's own actions: 100 of them with 300 characters each answer about 42 KB.

- **`list_actions` with no arguments.** FROM the full row of every action, in indented JSON, TO a short row of every action, in compact JSON: `name`, `objectName`, `namespace`, `description` (the label where there is none), `params` as names, `unavailable` as its `code`, `requiresRecord` and `requiresConfirmation` only when true, and `face` only when another row has the same name. The app's own actions come before the platform's, and `note` says how to get the rest. No action is dropped. The description of an action the platform's own packages declare stops after a whole sentence when it is over 300 characters, and ends in ` …`; its first sentence is always whole. An app's description is never cut, also not on an action the app declares on a `sys_*` object. An action whose package the server cannot tell counts as the app's.
- **The full rows.** `list_actions` now takes `actionName` (a name or a face), `objectName` and `namespace`, and answers the full rows of the actions they name, as before this change. A caller that needs `label`, `type`, `operation`, `face`, `aiExposed`, `displayOnlyConditions`, a param's `type`, `required`, `description` or `enum`, or `unavailable.reason` asks for them there.
- **One address, one answer.** Asked for an action by name, `list_actions` and `run_action` give the same answer: what `run_action` refuses for the caller whatever the call carries, `list_actions` refuses in the same words, so asking for an action says nothing that running it would not. The one exception is an action with no handler, which `run_action` finds out by running; `list_actions` runs nothing and answers its own `404` `RESOURCE_NOT_FOUND`. An object or a namespace with no listed action answers `404` `RESOURCE_NOT_FOUND`, whether or not it exists.
- **`json` params, for an AI caller.** FROM handing the JSON text of a list or an object to the action as text TO refusing it `400` `VALIDATION_ERROR`: `Action param "lines" (json): Invalid input: expected array, received string. Send the list itself, not its JSON text`. It holds for MCP `run_action`, for a tool record, and for a host's `dispatchAction` under `posture: 'ai'`. Way out: send the value itself. Any other string is still accepted, REST `/actions` is unchanged, and the text is never parsed for the caller. It is asked of the params an action declares; the inputs of a flow whose action declares none reach the flow as they are sent, as before. `OS_ALLOW_LAX_ACTION_PARAMS=1` turns this refusal into a warning, as it does every other refusal of a param. A call that was waiting for a person's approval with a list as text when the server was upgraded is refused the same way when it is approved: send it again with the list itself.
- **A flow input that is a record id.** An input variable that declares an `objectName` takes the id of one record, and the run refuses a list or an object there. One of type `record` or `object` was listed as `object`, and one of type `list` as `array`. It is listed as `string` now, with `Record id` in its description, whatever its data type says; one of type `number` keeps `number`. The object is not named. `summarizeFlowInputParams` (`@objectstack/runtime`) answers the same.
- **`ai.paramHints`.** What an action's author wrote for the model about a param is on the full row: its `description` in place of the param's label and help text, its `enum`, where it holds text, in place of the options. Nothing in the open edition read them before.
- **The platform's texts.** The descriptions an AI caller reads for `ban_user`, `delete_sso_provider`, `remove_member`, `leave_organization` and `approval_recall` say what the action ends for good, or changes back, in their first 300 characters, so the short row says it. What the actions do is unchanged, and so is every question the Console asks a person.

For a bridge implementer: `McpActionBridge` gains the optional member `refuseUnlistedAction(name, { objectName?, namespace? })`, which throws what `runAction` would throw for that address and runs nothing. The runtime's bridge supplies it. Without it such a request is answered `404`. `McpActionSummary` gains the optional `platformOwned`, `true` on an action a platform package declares: `list_actions` sorts and cuts by it and does not answer it. Without it every action is the app's, whole and in the order the bridge gives. `validateActionParams` (`@objectstack/spec`) takes `refuseJsonText`, off by default.

The served `SKILL.md`, and the Console's download of it, describe the two steps.
